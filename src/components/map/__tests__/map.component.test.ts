import { expect, fixture, html, waitUntil } from '@open-wc/testing'
import Feature from 'ol/Feature.js'
import Point from 'ol/geom/Point.js'
import type TileLayer from 'ol/layer/Tile.js'
import VectorLayer from 'ol/layer/Vector.js'
import ImageTile from 'ol/source/ImageTile.js'
import VectorSource from 'ol/source/Vector.js'
import WMTS from 'ol/source/WMTS.js'
import sinon from 'sinon'
import { gibsApi } from '../../../apis/gibs.api.js'
import { apiClient } from '../../../lib/api.client.js'
import {
    queryClientPersister,
    sharedQueryClient,
    type TerraQueryClient,
} from '../../../mixins/query-client.mixin.js'
import { clearGibsCapabilitiesCache } from '../layers/gibs.layer.js'
import type TerraMap from '../map.component.js'
import { LatLng } from '../models/LatLng.js'
import '../map.js'

function makeCapabilitiesXml(projection: string, matrixSet: string) {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.0.0">
    <Contents>
        <Layer>
            <ows:Title>Test Layer</ows:Title>
            <ows:Identifier>TestLayer</ows:Identifier>
            <Style isDefault="true">
                <ows:Identifier>default</ows:Identifier>
            </Style>
            <Format>image/jpeg</Format>
            <Dimension>
                <ows:Identifier>Time</ows:Identifier>
                <Default>default</Default>
                <Value>2024-06-01</Value>
            </Dimension>
            <TileMatrixSetLink>
                <TileMatrixSet>${matrixSet}</TileMatrixSet>
            </TileMatrixSetLink>
            <ResourceURL format="image/jpeg" resourceType="tile" template="https://example.com/${projection}/TestLayer/default/{Time}/${matrixSet}/{TileMatrix}/{TileRow}/{TileCol}.jpg"/>
        </Layer>
        <TileMatrixSet>
            <ows:Identifier>${matrixSet}</ows:Identifier>
            <ows:SupportedCRS>urn:ogc:def:crs:${projection.replace(':', '::')}</ows:SupportedCRS>
            <TileMatrix>
                <ows:Identifier>0</ows:Identifier>
                <ScaleDenominator>279541132.0143589</ScaleDenominator>
                <TopLeftCorner>-180 90</TopLeftCorner>
                <TileWidth>512</TileWidth>
                <TileHeight>512</TileHeight>
                <MatrixWidth>2</MatrixWidth>
                <MatrixHeight>1</MatrixHeight>
            </TileMatrix>
        </TileMatrixSet>
    </Contents>
</Capabilities>`
}

afterEach(() => {
    sinon.restore()
})

describe('<terra-map> layers (gibs)', () => {
    let originalFetch: typeof fetch

    beforeEach(() => {
        originalFetch = window.fetch
        stubFetch(makeCapabilitiesXml('EPSG:3857', 'GoogleMapsCompatible_Level9'))
    })

    afterEach(() => {
        sinon.restore()
        window.fetch = originalFetch
    })

    function stubFetch(xml: string) {
        window.fetch = (async (input: RequestInfo | URL) => {
            if (String(input).includes('visualizations.umm_json')) {
                return new Response(JSON.stringify({ hits: 0, items: [] }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                })
            }
            return new Response(xml, { status: 200 })
        }) as typeof fetch
    }

    describe('attribute parsing', () => {
        it('parses a JSON array from the layers attribute', async () => {
            const el = await fixture<TerraMap>(html`
                <terra-map
                    layers='[{ "type": "gibs", "name": "imagery", "layer": "TestLayer", "title": "Custom Title" }]'
                ></terra-map>
            `)

            expect(el.layers).to.deep.equal([
                {
                    type: 'gibs',
                    name: 'imagery',
                    layer: 'TestLayer',
                    title: 'Custom Title',
                },
            ])
        })

        it('falls back to an empty array for missing/invalid JSON', async () => {
            const el = await fixture<TerraMap>(
                html`<terra-map layers="not json"></terra-map>`
            )

            expect(el.layers).to.deep.equal([])
        })

        it('falls back to an empty array when the parsed value is not an array', async () => {
            const el = await fixture<TerraMap>(
                html`<terra-map layers='{ "name": "imagery" }'></terra-map>`
            )

            expect(el.layers).to.deep.equal([])
        })
    })

    describe('declared up front (EPSG:3857, sync)', () => {
        it('adds a layer for each entry in layers', async () => {
            const el = await fixture<TerraMap>(html`
                <terra-map
                    layers='[{ "type": "gibs", "name": "imagery", "layer": "TestLayer" }]'
                ></terra-map>
            `)

            await waitUntil(() => el.getLayer('imagery'))

            const layer = el.getLayer('imagery') as TileLayer | undefined
            expect(layer).to.exist
            expect(layer?.getSource()).to.be.instanceOf(ImageTile)
        })

        it('emits terra-map-layer-change once the layer is built', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            const changeSpy = sinon.spy()
            el.addEventListener('terra-map-layer-change', changeSpy)

            el.layers = [{ type: 'gibs', name: 'imagery', layer: 'TestLayer' }]

            await waitUntil(() => changeSpy.called)

            const detail = changeSpy.firstCall.args[0].detail
            expect(detail).to.deep.equal({ name: 'imagery', type: 'gibs' })
        })
    })

    describe('showBoundary', () => {
        function boundaryFeatures(el: TerraMap) {
            const boundaryLayer = el.getLayer('terra-boundaries') as VectorLayer
            return boundaryLayer.getSource()!.getFeatures()
        }

        it('draws a boundary feature for an entry with showBoundary and extent', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                {
                    type: 'gibs',
                    name: 'imagery',
                    layer: 'TestLayer',
                    extent: [-10, -10, 10, 10],
                    showBoundary: true,
                },
            ]
            await waitUntil(() => el.getLayer('imagery'))

            const features = boundaryFeatures(el)
            expect(features.length).to.equal(1)
            expect(features[0].get('layerName')).to.equal('imagery')
        })

        it('draws a boundary feature for an entry with extent when showBoundary is omitted', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                {
                    type: 'gibs',
                    name: 'imagery',
                    layer: 'TestLayer',
                    extent: [-10, -10, 10, 10],
                },
            ]
            await waitUntil(() => el.getLayer('imagery'))

            const features = boundaryFeatures(el)
            expect(features.length).to.equal(1)
            expect(features[0].get('layerName')).to.equal('imagery')
        })

        it('does not draw a boundary feature when showBoundary is false, even with an extent', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                {
                    type: 'gibs',
                    name: 'imagery',
                    layer: 'TestLayer',
                    extent: [-10, -10, 10, 10],
                    showBoundary: false,
                },
            ]
            await waitUntil(() => el.getLayer('imagery'))

            expect(boundaryFeatures(el).length).to.equal(0)
        })

        it('does not draw a boundary feature when showBoundary is set without an extent', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                {
                    type: 'gibs',
                    name: 'imagery',
                    layer: 'TestLayer',
                    showBoundary: true,
                },
            ]
            await waitUntil(() => el.getLayer('imagery'))

            expect(boundaryFeatures(el).length).to.equal(0)
        })

        it('removes the boundary feature when the layer entry is removed', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                {
                    type: 'gibs',
                    name: 'imagery',
                    layer: 'TestLayer',
                    extent: [-10, -10, 10, 10],
                    showBoundary: true,
                },
            ]
            await waitUntil(() => boundaryFeatures(el).length === 1)

            el.layers = []
            await waitUntil(() => !el.getLayer('imagery'))

            expect(boundaryFeatures(el).length).to.equal(0)
        })
    })

    describe('forProjection (async, non-EPSG:3857)', () => {
        it('adds the resolved layer once the GetCapabilities fetch completes', async () => {
            stubFetch(makeCapabilitiesXml('EPSG:3413', '1km'))

            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                {
                    type: 'gibs',
                    name: 'polar',
                    layer: 'TestLayer',
                    projection: 'EPSG:3413',
                },
            ]

            await waitUntil(() => el.getLayer('polar'))

            const layer = el.getLayer('polar') as TileLayer | undefined
            expect(layer).to.exist
            expect(layer?.getSource()).to.be.instanceOf(WMTS)
        })

        it('gates declarative GIBS layer builds on queryClientReady hydration', async () => {
            clearGibsCapabilitiesCache()
            sharedQueryClient.clear()
            ;(sharedQueryClient as TerraQueryClient).resetPersistence()

            const capabilitiesXml = makeCapabilitiesXml('EPSG:3413', '1km')
            let resolveRestore!: () => void
            const restoreStub = sinon
                .stub(queryClientPersister, 'restoreClient')
                .returns(
                    new Promise<undefined>(resolve => {
                        resolveRestore = () => {
                            sharedQueryClient.setQueryData(
                                ['gibs', 'capabilities', 'epsg3413'],
                                capabilitiesXml
                            )
                            resolve(undefined)
                        }
                    })
                )

            const getCapStub = sinon
                .stub(gibsApi, 'getCapabilitiesXml')
                .resolves(capabilitiesXml)

            try {
                const el = document.createElement('terra-map') as TerraMap
                el.layers = [
                    {
                        type: 'gibs',
                        name: 'polar-gated',
                        layer: 'TestLayer',
                        projection: 'EPSG:3413',
                    },
                ]
                document.body.appendChild(el)

                // Allow firstUpdated and initial tick to run while restoreClient is pending
                await new Promise(r => setTimeout(r, 50))

                // Capabilities fetch must NOT have been called while hydration is pending
                expect(getCapStub.called).to.be.false
                expect(el.getLayer('polar-gated')).to.be.undefined

                // Resolve hydration gate (hydrating capabilities into sharedQueryClient)
                resolveRestore()
                await waitUntil(
                    () => el.getLayer('polar-gated') !== undefined,
                    'layer added after hydration'
                )

                // Hydrated cache satisfied the query without hitting the network
                expect(getCapStub.called).to.be.false
                el.remove()
            } finally {
                restoreStub.restore()
                getCapStub.restore()
                clearGibsCapabilitiesCache()
                sharedQueryClient.clear()
            }
        })
    })

    describe('projection', () => {
        it('defaults to EPSG:3857', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

            expect(el.projection).to.equal('EPSG:3857')
        })

        it('passes the projection attribute through to the map view', async () => {
            const el = await fixture<TerraMap>(
                html`<terra-map projection="EPSG:3413"></terra-map>`
            )

            expect(el.projection).to.equal('EPSG:3413')
        })

        it('warns when a gibs layers entry does not match the configured projection', async () => {
            stubFetch(makeCapabilitiesXml('EPSG:3413', '1km'))
            const warnSpy = sinon.spy(console, 'warn')

            try {
                const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
                el.layers = [
                    {
                        type: 'gibs',
                        name: 'polar',
                        layer: 'TestLayer',
                        projection: 'EPSG:3413',
                    },
                ]

                await waitUntil(() => el.getLayer('polar'), 'polar layer was added', {
                    timeout: 4000,
                })

                expect(
                    warnSpy.calledWith(
                        sinon.match(/published in EPSG:3413.*EPSG:3857/)
                    )
                ).to.be.true
            } finally {
                warnSpy.restore()
            }
        })

        it('does not warn when a gibs layers entry matches the configured projection', async () => {
            stubFetch(makeCapabilitiesXml('EPSG:3413', '1km'))
            const warnSpy = sinon.spy(console, 'warn')

            try {
                const el = await fixture<TerraMap>(
                    html`<terra-map projection="EPSG:3413"></terra-map>`
                )
                el.layers = [
                    {
                        type: 'gibs',
                        name: 'polar',
                        layer: 'TestLayer',
                        projection: 'EPSG:3413',
                    },
                ]

                await waitUntil(() => el.getLayer('polar'), 'polar layer was added', {
                    timeout: 4000,
                })

                expect(warnSpy.called).to.be.false
            } finally {
                warnSpy.restore()
            }
        })
    })

    describe('vector gibs layers (type: "gibs-vector")', () => {
        function stubVectorFetch() {
            stubFetch(
                `<?xml version="1.0" encoding="UTF-8"?>
<Capabilities xmlns="http://www.opengis.net/wmts/1.0" xmlns:ows="http://www.opengis.net/ows/1.1" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.0.0">
    <Contents>
        <Layer>
            <ows:Title>GRanD_Dams</ows:Title>
            <ows:Identifier>GRanD_Dams</ows:Identifier>
            <Style isDefault="true"><ows:Identifier>default</ows:Identifier></Style>
            <Format>application/vnd.mapbox-vector-tile</Format>
            <TileMatrixSetLink><TileMatrixSet>2km</TileMatrixSet></TileMatrixSetLink>
            <ResourceURL format="application/vnd.mapbox-vector-tile" resourceType="tile" template="https://example.com/epsg4326/GRanD_Dams/default/{Time}/2km/{TileMatrix}/{TileRow}/{TileCol}.mvt"/>
        </Layer>
        <TileMatrixSet>
            <ows:Identifier>2km</ows:Identifier>
            <ows:SupportedCRS>urn:ogc:def:crs:EPSG::4326</ows:SupportedCRS>
            <TileMatrix>
                <ows:Identifier>0</ows:Identifier>
                <ScaleDenominator>279541132.0143589</ScaleDenominator>
                <TopLeftCorner>-180 90</TopLeftCorner>
                <TileWidth>512</TileWidth>
                <TileHeight>512</TileHeight>
                <MatrixWidth>2</MatrixWidth>
                <MatrixHeight>1</MatrixHeight>
            </TileMatrix>
        </TileMatrixSet>
    </Contents>
</Capabilities>`
            )
        }

        it('adds a VectorTileLayer for a type: "gibs-vector" entry', async () => {
            stubVectorFetch()

            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [{ type: 'gibs-vector', name: 'dams', layer: 'GRanD_Dams' }]

            await waitUntil(() => el.getLayer('dams'))

            expect(el.getLayer('dams')).to.exist
        })
    })

    describe('getFeaturesAtPixel', () => {
        it('delegates to the underlying map service', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

            expect(() => el.getFeaturesAtPixel([0, 0])).to.not.throw()
        })
    })

    describe('diffing on updates', () => {
        it('removes a layer whose entry is dropped from the array', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [{ type: 'gibs', name: 'imagery', layer: 'TestLayer' }]
            await waitUntil(() => el.getLayer('imagery'))

            el.layers = []
            await waitUntil(() => !el.getLayer('imagery'))

            expect(el.getLayer('imagery')).to.not.exist
        })

        it('rebuilds a layer whose config changed', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                {
                    type: 'gibs',
                    name: 'imagery',
                    layer: 'TestLayer',
                    date: '2024-06-01',
                },
            ]
            await waitUntil(() => el.getLayer('imagery'))
            const firstLayer = el.getLayer('imagery')

            el.layers = [
                {
                    type: 'gibs',
                    name: 'imagery',
                    layer: 'TestLayer',
                    date: '2024-06-02',
                },
            ]
            await waitUntil(() => el.getLayer('imagery') !== firstLayer)

            const secondLayer = el.getLayer('imagery')
            expect(secondLayer).to.exist
            expect(secondLayer).to.not.equal(firstLayer)
        })

        it('leaves an unchanged entry alone', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [{ type: 'gibs', name: 'imagery', layer: 'TestLayer' }]
            await waitUntil(() => el.getLayer('imagery'))
            const firstLayer = el.getLayer('imagery')

            // re-assign an equivalent (but new) array reference
            el.layers = [{ type: 'gibs', name: 'imagery', layer: 'TestLayer' }]
            await el.updateComplete

            expect(el.getLayer('imagery')).to.equal(firstLayer)
        })

        it('updates opacity on an existing layer in-place without rebuilding it', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                { type: 'gibs', name: 'imagery', layer: 'TestLayer', opacity: 1 },
            ]
            await waitUntil(() => el.getLayer('imagery'))
            const firstLayer = el.getLayer('imagery')

            // Update opacity only
            el.layers = [
                { type: 'gibs', name: 'imagery', layer: 'TestLayer', opacity: 0.5 },
            ]
            await el.updateComplete

            // The layer instance should be the exact same object (not rebuilt)
            expect(el.getLayer('imagery')).to.equal(firstLayer)
            expect(firstLayer?.getOpacity()).to.equal(0.5)
        })

        it('applies initial opacity when building a layer', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            el.layers = [
                { type: 'gibs', name: 'imagery', layer: 'TestLayer', opacity: 0.4 },
            ]
            await waitUntil(() => el.getLayer('imagery'))

            expect(el.getLayer('imagery')?.getOpacity()).to.equal(0.4)
        })

        it('does not re-trigger layersChanged when layers is set to an equivalent array', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            const spy = sinon.spy(el, 'layersChanged')

            el.layers = [{ type: 'gibs', name: 'imagery', layer: 'TestLayer' }]
            await el.updateComplete
            expect(spy.callCount).to.equal(1)

            // Set to a new array instance with identical configuration
            el.layers = [{ type: 'gibs', name: 'imagery', layer: 'TestLayer' }]
            await el.updateComplete

            // hasChanged returns false, so layersChanged is not called again
            expect(spy.callCount).to.equal(1)
        })
    })
})

describe('<terra-map> bearer token', () => {
    it('exposes bearerToken via the bearer-token attribute (AuthMixin)', async () => {
        const el = await fixture<TerraMap>(
            html`<terra-map bearer-token="test-token"></terra-map>`
        )

        expect(el.bearerToken).to.equal('test-token')
    })
})

describe('<terra-map> layers (geotiff)', () => {
    // NOTE: `ol/source/GeoTIFF.js` statically imports the `geotiff` npm
    // package, which only ships Node and bundled-browser builds - not a
    // plain unbundled ESM build - so web-test-runner's unbundled dev server
    // can't load it (a pre-existing, environment-level constraint; a bundled
    // build, e.g. `npm run build`, resolves it fine). That means every
    // geotiff-type `layers` build attempt below rejects, exercising
    // `layersChanged`'s error path, diffing, and cleanup logic - just not the
    // happy-path layer construction itself (covered indirectly by
    // `geotiff.layer.test.ts`'s unit tests of the underlying math).

    it('emits an error event when the layer fails to build', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const changeSpy = sinon.spy()
        el.addEventListener('terra-map-layer-change', changeSpy)

        el.layers = [
            {
                type: 'geotiff',
                name: 'my-data',
                url: 'https://example.com/data.tif',
            },
        ]

        await waitUntil(() => changeSpy.called)

        const detail = changeSpy.firstCall.args[0].detail
        expect(detail.name).to.equal('my-data')
        expect(detail.type).to.equal('geotiff')
        expect(detail.error).to.be.instanceOf(Error)
        expect(el.getLayer('my-data')).to.not.exist
        expect(el.getGeoTiffLayerInfo('my-data')).to.be.undefined
    })

    it('removes a dropped entry without throwing, even if it never finished building', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        el.layers = [
            {
                type: 'geotiff',
                name: 'my-data',
                url: 'https://example.com/data.tif',
            },
        ]
        await el.updateComplete

        expect(() => {
            el.layers = []
        }).to.not.throw()
        await el.updateComplete

        expect(el.getLayer('my-data')).to.not.exist
        expect(el.getGeoTiffLayerInfo('my-data')).to.be.undefined
    })

    it('getGeoTiffValueAtPixel returns undefined for a layer that never finished building', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        el.layers = [
            {
                type: 'geotiff',
                name: 'my-data',
                url: 'https://example.com/data.tif',
            },
        ]
        await el.updateComplete

        expect(el.getGeoTiffValueAtPixel('my-data', [0, 0])).to.be.undefined
    })

    it('does not throw when the config changes again before the previous attempt settles', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

        el.layers = [
            {
                type: 'geotiff',
                name: 'my-data',
                url: 'https://example.com/a.tif',
            },
        ]
        el.layers = [
            {
                type: 'geotiff',
                name: 'my-data',
                url: 'https://example.com/b.tif',
            },
        ]

        // give both build attempts a chance to settle
        await new Promise(resolve => setTimeout(resolve, 50))

        expect(el.getGeoTiffLayerInfo('my-data')).to.be.undefined
        expect(el.getLayer('my-data')).to.not.exist
    })

    it('rebuilds Harmony-backed geotiff layers when bearerToken changes after mount', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

        el.bearerToken = undefined
        await el.updateComplete

        el.layers = [
            {
                type: 'geotiff',
                name: 'my-data',
                url: 'https://harmony.earthdata.nasa.gov/data.tif',
            },
        ]
        await el.updateComplete
        // let the initial (token-less) build attempt settle before touching bearerToken
        await new Promise(resolve => setTimeout(resolve, 50))

        const removeLayerSpy = sinon.spy(el, 'removeLayer')

        // bearer token becomes available after the initial (unauthenticated,
        // and thus failed/rejected) load
        el.bearerToken = 'a-fresh-test-token'
        await el.updateComplete

        // the layer should be torn down and rebuilt with the token now
        // available, rather than being left stale
        expect(removeLayerSpy.calledWith('my-data')).to.be.true
    })

    it('does not rebuild non-Harmony geotiff layers when bearerToken changes', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

        el.bearerToken = undefined
        await el.updateComplete

        el.layers = [
            {
                type: 'geotiff',
                name: 'my-data',
                url: 'https://example.com/data.tif',
            },
        ]
        await el.updateComplete
        await new Promise(resolve => setTimeout(resolve, 50))

        const removeLayerSpy = sinon.spy(el, 'removeLayer')

        el.bearerToken = 'a-fresh-test-token'
        await el.updateComplete

        expect(removeLayerSpy.called).to.be.false
    })

    it('updates GeoTIFF opacity in-place without rebuilding when only presentation fields change', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const layer = new VectorLayer({ source: new VectorSource() })
        layer.set('info', {
            layer,
            min: 0,
            max: 1,
            colorStops: [],
            legendValues: [],
            projection: 'EPSG:4326',
            noDataValue: -9999,
        })
        el.addLayer(layer, { name: 'my-data', title: 'Initial Title' })

        const removeLayerSpy = sinon.spy(el, 'removeLayer')
        const prev = [
            {
                type: 'geotiff' as const,
                name: 'my-data',
                url: 'https://example.com/data.tif',
                title: 'Initial Title',
                opacity: 1,
            },
        ]
        const next = [{ ...prev[0], opacity: 0.4 }]

        await el.layersChanged(prev, next)

        expect(removeLayerSpy.called).to.be.false
        expect(layer.getOpacity()).to.equal(0.4)
    })

    it('rebuilds a GeoTIFF layer when title or position changes instead of ignoring it', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const layer = new VectorLayer({ source: new VectorSource() })
        layer.set('info', {
            layer,
            min: 0,
            max: 1,
            colorStops: [],
            legendValues: [],
            projection: 'EPSG:4326',
            noDataValue: -9999,
        })
        el.addLayer(layer, { name: 'my-data', title: 'Initial Title' })

        const removeLayerSpy = sinon.spy(el, 'removeLayer')
        const errorStub = sinon.stub(console, 'error')
        try {
            const prev = [
                {
                    type: 'geotiff' as const,
                    name: 'my-data',
                    url: 'https://example.com/data.tif',
                    title: 'Initial Title',
                },
            ]
            const next = [{ ...prev[0], title: 'Updated Title' }]

            await el.layersChanged(prev, next)

            expect(removeLayerSpy.calledWith('my-data')).to.be.true
        } finally {
            errorStub.restore()
        }
    })
})

describe('<terra-map> layers (geojson)', () => {
    const POINT_FEATURE_COLLECTION = {
        type: 'FeatureCollection',
        features: [
            {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [-77.0369, 38.9072] },
                properties: { name: 'Washington, D.C.' },
            },
        ],
    }

    it('builds a geojson layer from a declarative `layers` entry', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        el.layers = [
            { type: 'geojson', name: 'my-shapes', data: POINT_FEATURE_COLLECTION },
        ]

        await waitUntil(() => el.getLayer('my-shapes'))

        expect(el.getLayer('my-shapes')).to.exist
        expect(el.getGeoJsonLayerInfo('my-shapes')?.featureCount).to.equal(1)
    })

    it('emits terra-map-layer-change with info on success', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const changeSpy = sinon.spy()
        el.addEventListener('terra-map-layer-change', changeSpy)

        el.layers = [
            { type: 'geojson', name: 'my-shapes', data: POINT_FEATURE_COLLECTION },
        ]

        await waitUntil(() => changeSpy.called)

        const detail = changeSpy.firstCall.args[0].detail
        expect(detail.name).to.equal('my-shapes')
        expect(detail.type).to.equal('geojson')
        expect(detail.info.featureCount).to.equal(1)
    })

    it('emits terra-map-layer-change with an error when the GeoJSON is malformed', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const changeSpy = sinon.spy()
        el.addEventListener('terra-map-layer-change', changeSpy)

        el.layers = [{ type: 'geojson', name: 'bad', data: { type: 'NotAThing' } }]

        await waitUntil(() => changeSpy.called)

        const detail = changeSpy.firstCall.args[0].detail
        expect(detail.name).to.equal('bad')
        expect(detail.error).to.be.instanceOf(Error)
        expect(el.getLayer('bad')).to.not.exist
    })

    it('updates opacity in-place without rebuilding on presentation-only changes', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        el.layers = [
            {
                type: 'geojson',
                name: 'my-shapes',
                data: POINT_FEATURE_COLLECTION,
                opacity: 1,
            },
        ]
        await waitUntil(() => el.getLayer('my-shapes'))

        const removeLayerSpy = sinon.spy(el, 'removeLayer')
        el.layers = [
            {
                type: 'geojson',
                name: 'my-shapes',
                data: POINT_FEATURE_COLLECTION,
                opacity: 0.4,
            },
        ]
        await el.updateComplete

        expect(removeLayerSpy.called).to.be.false
        expect(el.getLayer('my-shapes')?.getOpacity()).to.equal(0.4)
    })

    it('rebuilds the layer when `data` changes', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        el.layers = [
            { type: 'geojson', name: 'my-shapes', data: POINT_FEATURE_COLLECTION },
        ]
        await waitUntil(() => el.getLayer('my-shapes'))

        const removeLayerSpy = sinon.spy(el, 'removeLayer')
        const otherCollection = {
            type: 'FeatureCollection',
            features: [
                { type: 'Feature', geometry: { type: 'Point', coordinates: [0, 0] } },
            ],
        }
        el.layers = [{ type: 'geojson', name: 'my-shapes', data: otherCollection }]
        await waitUntil(() => removeLayerSpy.calledWith('my-shapes'))

        expect(removeLayerSpy.calledWith('my-shapes')).to.be.true
    })

    it('removes the layer when dropped from `layers`', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        el.layers = [
            { type: 'geojson', name: 'my-shapes', data: POINT_FEATURE_COLLECTION },
        ]
        await waitUntil(() => el.getLayer('my-shapes'))

        el.layers = []
        await el.updateComplete

        expect(el.getLayer('my-shapes')).to.not.exist
    })

    describe('addGeoJsonLayer()', () => {
        it('adds a layer with a generated name when none is given', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

            const name = await el.addGeoJsonLayer(POINT_FEATURE_COLLECTION)

            expect(name).to.be.a('string')
            expect(el.getLayer(name)).to.exist
            expect(el.getGeoJsonLayerInfo(name)?.featureCount).to.equal(1)
        })

        it('adds a layer under a given name, retrievable via getLayers()/getLayer()', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

            const name = await el.addGeoJsonLayer(POINT_FEATURE_COLLECTION, {
                name: 'my-shapes',
            })

            expect(name).to.equal('my-shapes')
            expect(el.getLayers()?.map(l => l.get('name'))).to.include('my-shapes')
        })

        it('removeLayer() cleans up a layer added via addGeoJsonLayer()', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
            const name = await el.addGeoJsonLayer(POINT_FEATURE_COLLECTION, {
                name: 'my-shapes',
            })

            el.removeLayer(name)

            expect(el.getLayer(name)).to.not.exist
        })

        it('rejects for malformed GeoJSON', async () => {
            const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

            let error: Error | undefined
            try {
                await el.addGeoJsonLayer({ type: 'NotAThing' })
            } catch (e) {
                error = e as Error
            }

            expect(error).to.exist
        })
    })
})

describe('<terra-map> layer picker', () => {
    it('emits terra-map-layer-toggle and switches base layers when a radio option is selected', async () => {
        const el = await fixture<TerraMap>(
            html`<terra-map show-layer-picker></terra-map>`
        )
        const toggleSpy = sinon.spy()
        el.addEventListener('terra-map-layer-toggle', toggleSpy)

        const toggleBtn = el.shadowRoot?.querySelector(
            '.layer-picker-toggle'
        ) as HTMLButtonElement
        expect(toggleBtn.style.display).to.equal('flex')

        toggleBtn.click()

        const radios = el.shadowRoot?.querySelectorAll(
            '.layer-picker-panel input[type="radio"]'
        ) as NodeListOf<HTMLInputElement>
        expect(radios.length).to.equal(4)

        // Select Corrected Reflectance (True Color) (second base layer)
        radios[1].checked = true
        radios[1].dispatchEvent(new Event('change'))

        expect(el.getLayer('base')?.getVisible()).to.be.false
        expect(el.getLayer('true-color')?.getVisible()).to.be.true
        expect(el.getLayer('land-water')?.getVisible()).to.be.false
        expect(el.getLayer('topo')?.getVisible()).to.be.false

        expect(toggleSpy.calledOnce).to.be.true
        const detail = toggleSpy.firstCall.args[0].detail
        expect(detail).to.include({
            name: 'true-color',
            title: 'Corrected Reflectance (True Color)',
            type: 'base',
            visible: true,
        })
        expect(detail.layer).to.equal(el.getLayer('true-color'))
    })

    it('synchronizes showGraticule when the Graticule overlay checkbox is toggled', async () => {
        const el = await fixture<TerraMap>(
            html`<terra-map show-layer-picker show-graticule></terra-map>`
        )
        expect(el.showGraticule).to.be.true
        expect(el.getLayer('terra-graticule')?.getVisible()).to.be.true

        const toggleBtn = el.shadowRoot?.querySelector(
            '.layer-picker-toggle'
        ) as HTMLButtonElement
        toggleBtn.click()

        const checkboxes = el.shadowRoot?.querySelectorAll(
            '.layer-picker-panel input[type="checkbox"]'
        ) as NodeListOf<HTMLInputElement>
        // Graticule is the third overlay (after International Boundaries and Place Labels)
        expect(checkboxes[2].checked).to.be.true

        checkboxes[2].checked = false
        checkboxes[2].dispatchEvent(new Event('change'))

        expect(el.showGraticule).to.be.false
        expect(el.getLayer('terra-graticule')?.getVisible()).to.be.false
    })

    it('assigns custom title to the layer when provided', async () => {
        const el = await fixture<TerraMap>(html`
            <terra-map
                layers='[{ "type": "gibs", "name": "imagery", "title": "Custom Title", "layer": "TestLayer" }]'
            ></terra-map>
        `)

        await waitUntil(() => el.getLayer('imagery'))
        const layer = el.getLayer('imagery')

        expect(layer?.get('name')).to.equal('imagery')
        expect(layer?.get('title')).to.equal('Custom Title')
    })

    it('falls back to name as layer title when title not provided', async () => {
        const el = await fixture<TerraMap>(html`
            <terra-map
                layers='[{ "type": "gibs", "name": "layer_name", "layer": "TestLayer" }]'
            ></terra-map>
        `)

        await waitUntil(() => el.getLayer('layer_name'))
        const layer = el.getLayer('layer_name')

        expect(layer?.get('name')).to.equal('layer_name')
        expect(layer?.get('title')).to.equal('layer_name')
    })
})

describe('<terra-map> collection-id', () => {
    const ENTRY_ID = 'AIRS2RET_NRT_7.0'

    let apiGetStub: sinon.SinonStub

    /** Stubs `apiClient.get` so only `collections.json` requests resolve with `response` — other requests (e.g. the map's unrelated Giovanni shapefiles query) are left alone. */
    function stubCollectionTags(response: unknown) {
        apiGetStub.callsFake((url: string) => {
            if (url.includes('collections.json')) {
                return Promise.resolve(response)
            }
            if (url.includes('wmts.cgi')) {
                const proj = url.includes('epsg3413')
                    ? 'EPSG:3413'
                    : url.includes('epsg3031')
                      ? 'EPSG:3031'
                      : url.includes('epsg4326')
                        ? 'EPSG:4326'
                        : 'EPSG:3857'
                const matrix =
                    proj === 'EPSG:3857'
                        ? 'GoogleMapsCompatible_Level9'
                        : proj === 'EPSG:4326'
                          ? '2km'
                          : '1km'
                return Promise.resolve(makeCapabilitiesXml(proj, matrix))
            }
            return Promise.resolve({ categories: [] })
        })
    }

    function makeTagsResponse(
        entries: Array<{
            product: string
            geographic?: boolean
            arctic?: boolean
            antarctic?: boolean
        }>
    ) {
        return {
            feed: {
                entry: [
                    {
                        tags: {
                            'edsc.extra.serverless.gibs': {
                                data: entries.map(entry => ({
                                    product: entry.product,
                                    title: entry.product,
                                    source: 'Test',
                                    group: 'overlays',
                                    format: 'png',
                                    layerPeriod: 'Daily',
                                    geographic: entry.geographic ?? true,
                                    geographic_resolution: '2km',
                                    arctic: entry.arctic ?? false,
                                    arctic_resolution: null,
                                    antarctic: entry.antarctic ?? false,
                                    antarctic_resolution: null,
                                    match: {},
                                    updated_at: '2026-10-19T12:45:17.245Z',
                                })),
                            },
                        },
                    },
                ],
            },
        }
    }

    beforeEach(() => {
        sharedQueryClient.clear()
        apiGetStub = sinon.stub(apiClient, 'get')
    })

    afterEach(() => {
        sharedQueryClient.clear()
        sinon.restore()
    })

    it('adds one layer per GIBS product tagged on the collection', async () => {
        stubCollectionTags(
            makeTagsResponse([
                { product: 'AIRS_L2_Surface_Air_Temperature_Day' },
                { product: 'AIRS_L2_Surface_Air_Temperature_Night' },
            ])
        )

        const el = await fixture<TerraMap>(
            html`<terra-map collection-id=${ENTRY_ID}></terra-map>`
        )

        await waitUntil(
            () => el.getLayer(`${ENTRY_ID}:AIRS_L2_Surface_Air_Temperature_Day`),
            'first collection layer was added',
            { timeout: 4000 }
        )
        await waitUntil(
            () => el.getLayer(`${ENTRY_ID}:AIRS_L2_Surface_Air_Temperature_Night`),
            'second collection layer was added',
            { timeout: 4000 }
        )

        expect(el.getLayer(`${ENTRY_ID}:AIRS_L2_Surface_Air_Temperature_Day`)).to
            .exist
        expect(el.getLayer(`${ENTRY_ID}:AIRS_L2_Surface_Air_Temperature_Night`)).to
            .exist
    })

    it('only makes the first resolved GIBS layer visible by default', async () => {
        stubCollectionTags(
            makeTagsResponse([
                { product: 'AIRS_L2_Surface_Air_Temperature_Day' },
                { product: 'AIRS_L2_Surface_Air_Temperature_Night' },
            ])
        )

        const el = await fixture<TerraMap>(
            html`<terra-map collection-id=${ENTRY_ID}></terra-map>`
        )

        await waitUntil(
            () => el.getLayer(`${ENTRY_ID}:AIRS_L2_Surface_Air_Temperature_Night`),
            'collection layer was added',
            { timeout: 4000 }
        )

        expect(
            el
                .getLayer(`${ENTRY_ID}:AIRS_L2_Surface_Air_Temperature_Day`)
                ?.getVisible()
        ).to.be.true
        expect(
            el
                .getLayer(`${ENTRY_ID}:AIRS_L2_Surface_Air_Temperature_Night`)
                ?.getVisible()
        ).to.be.false
    })

    it("only adds layers available in the map's current projection", async () => {
        stubCollectionTags(
            makeTagsResponse([
                { product: 'Geographic_Only', geographic: true, arctic: false },
                // 'TestLayer' is the layer identifier baked into makeCapabilitiesXml()
                { product: 'TestLayer', geographic: false, arctic: true },
            ])
        )

        const el = await fixture<TerraMap>(
            html`<terra-map
                collection-id=${ENTRY_ID}
                projection="EPSG:3413"
            ></terra-map>`
        )

        await waitUntil(
            () => el.getLayer(`${ENTRY_ID}:TestLayer`),
            'collection layer was added',
            { timeout: 4000 }
        )

        expect(el.getLayer(`${ENTRY_ID}:TestLayer`)).to.exist
        expect(el.getLayer(`${ENTRY_ID}:Geographic_Only`)).to.not.exist
    })

    it('removes the collection layers when collection-id is cleared', async () => {
        stubCollectionTags(makeTagsResponse([{ product: 'Test_Layer' }]))

        const el = await fixture<TerraMap>(
            html`<terra-map collection-id=${ENTRY_ID}></terra-map>`
        )

        await waitUntil(
            () => el.getLayer(`${ENTRY_ID}:Test_Layer`),
            'collection layer was added',
            { timeout: 4000 }
        )

        el.collectionId = undefined
        await waitUntil(
            () => !el.getLayer(`${ENTRY_ID}:Test_Layer`),
            'collection layer was removed',
            { timeout: 4000 }
        )

        expect(el.getLayer(`${ENTRY_ID}:Test_Layer`)).to.not.exist
    })

    it('looks up by entry_id[] when given an entry-id', async () => {
        stubCollectionTags(makeTagsResponse([]))

        await fixture<TerraMap>(
            html`<terra-map collection-id=${ENTRY_ID}></terra-map>`
        )

        await waitUntil(
            () =>
                apiGetStub
                    .getCalls()
                    .some(call => call.args[0].includes('collections.json')),
            'collections.json was fetched',
            { timeout: 4000 }
        )
        const call = apiGetStub
            .getCalls()
            .find(call => call.args[0].includes('collections.json'))
        expect(call?.args[0]).to.include(`entry_id[]=${ENTRY_ID}`)
    })

    it('looks up by concept-id when given a concept-id', async () => {
        const CONCEPT_ID = 'C1234567890-GES_DISC'
        stubCollectionTags(makeTagsResponse([]))

        await fixture<TerraMap>(
            html`<terra-map collection-id=${CONCEPT_ID}></terra-map>`
        )

        await waitUntil(
            () =>
                apiGetStub
                    .getCalls()
                    .some(call => call.args[0].includes('collections.json')),
            'collections.json was fetched',
            { timeout: 4000 }
        )
        const call = apiGetStub
            .getCalls()
            .find(call => call.args[0].includes('collections.json'))
        expect(call?.args[0]).to.include(`concept-id=${CONCEPT_ID}`)
        expect(call?.args[0]).to.not.include('entry_id')
    })
})

describe('<terra-map> navigation', () => {
    it('setZoom/getZoom round-trip through the public API', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

        el.setZoom(10)

        expect(el.getZoom()).to.equal(10)
    })

    it('setCenter/getCenter round-trip through the public API', async () => {
        const el = await fixture<TerraMap>(
            html`<terra-map style="width: 200px; height: 200px"></terra-map>`
        )

        el.setCenter(-74, 40.7)

        expect(el.getCenter()?.equals(new LatLng(40.7, -74), 1e-6)).to.be.true
    })

    it('zoomIn/zoomOut adjust the zoom level by one', async () => {
        const el = await fixture<TerraMap>(html`<terra-map zoom="5"></terra-map>`)

        el.zoomIn()
        expect(el.getZoom()).to.equal(6)

        el.zoomOut()
        expect(el.getZoom()).to.equal(5)
    })

    it('resetView restores the initial center/zoom', async () => {
        const el = await fixture<TerraMap>(
            html`<terra-map zoom="5" style="width: 200px; height: 200px"></terra-map>`
        )

        el.setZoom(10)
        el.setCenter(10, 20)

        el.resetView()

        expect(el.getZoom()).to.equal(5)
        expect(el.getCenter()?.equals(new LatLng(0, 0), 1e-6)).to.be.true
    })

    it('setRotation/getRotation round-trip through the public API', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)

        el.setRotation(Math.PI / 2)

        expect(el.getRotation()).to.equal(Math.PI / 2)
    })
})

describe('<terra-map> layer management', () => {
    it('getLayers() includes consumer-added layers and excludes built-ins', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const customLayer = new VectorLayer({ source: new VectorSource() })

        el.addLayer(customLayer, { name: 'custom' })

        const layers = el.getLayers()
        expect(layers).to.have.lengthOf(1)
        expect(layers?.[0]).to.equal(customLayer)
        expect(el.getLayer('terra-borders')).to.exist
    })

    it('setLayerVisibility/setLayerOpacity affect the underlying layer', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const customLayer = new VectorLayer({ source: new VectorSource() })
        el.addLayer(customLayer, { name: 'custom' })

        el.setLayerVisibility('custom', false)
        expect(customLayer.getVisible()).to.be.false

        el.setLayerOpacity('custom', 0.3)
        expect(customLayer.getOpacity()).to.equal(0.3)
    })

    it('setLayerOrder reorders consumer-added layers', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const a = new VectorLayer({ source: new VectorSource() })
        const b = new VectorLayer({ source: new VectorSource() })
        el.addLayer(a, { name: 'a', position: 'top' })
        el.addLayer(b, { name: 'b', position: 'top' })

        el.setLayerOrder(['b', 'a'])

        const all = el.getLayer('b') // sanity: still retrievable by name
        expect(all).to.equal(b)
    })

    it('clearLayers removes consumer-added layers but not built-ins', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const customLayer = new VectorLayer({ source: new VectorSource() })
        el.addLayer(customLayer, { name: 'custom' })

        el.clearLayers()

        expect(el.getLayer('custom')).to.not.exist
        expect(el.getLayer('terra-borders')).to.exist
    })

    it('fitToLayer/refreshLayer do not throw for an existing layer', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const source = new VectorSource()
        source.addFeature(new Feature(new Point([0, 0])))
        const customLayer = new VectorLayer({ source })
        el.addLayer(customLayer, { name: 'custom' })

        expect(() => el.fitToLayer('custom')).to.not.throw()
        expect(() => el.refreshLayer('custom')).to.not.throw()
    })
})

describe('<terra-map> events', () => {
    it('fires terra-map-ready synchronously during firstUpdated()', async () => {
        const el = document.createElement('terra-map') as TerraMap
        const readySpy = sinon.spy()
        el.addEventListener('terra-map-ready', readySpy)

        document.body.appendChild(el)
        await el.updateComplete

        expect(readySpy.calledOnce).to.be.true
        el.remove()
    })

    it('fires terra-map-move-end/terra-map-zoom-change from setCenter/setZoom', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const moveEndSpy = sinon.spy()
        const zoomChangeSpy = sinon.spy()
        el.addEventListener('terra-map-move-end', moveEndSpy)
        el.addEventListener('terra-map-zoom-change', zoomChangeSpy)

        el.setCenter(10, 20)
        el.setZoom(8)

        await waitUntil(() => moveEndSpy.called)
        await waitUntil(() => zoomChangeSpy.called)

        expect(moveEndSpy.firstCall.args[0].detail.center).to.be.instanceOf(LatLng)
        expect(zoomChangeSpy.firstCall.args[0].detail.zoom).to.equal(8)
    })

    it('fires terra-map-click/terra-map-double-click from real pointer events on the viewport', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        await el.renderComplete()

        const clickSpy = sinon.spy()
        const dblClickSpy = sinon.spy()
        el.addEventListener('terra-map-click', clickSpy)
        el.addEventListener('terra-map-double-click', dblClickSpy)

        const viewport = el.shadowRoot?.querySelector('.ol-viewport') as HTMLElement
        const rect = viewport.getBoundingClientRect()
        const options = {
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
            bubbles: true,
            button: 0,
            pointerId: 1,
            isPrimary: true,
        }
        const tap = () => {
            viewport.dispatchEvent(new PointerEvent('pointerdown', options))
            document.dispatchEvent(new PointerEvent('pointerup', options))
        }

        tap()
        await waitUntil(() => clickSpy.called)
        expect(clickSpy.firstCall.args[0].detail.latLng).to.be.instanceOf(LatLng)
        expect(clickSpy.firstCall.args[0].detail.pixel).to.be.an('array')

        tap()
        await waitUntil(() => dblClickSpy.called)
        expect(dblClickSpy.called).to.be.true
    })

    it('wires terra-map-layer-error for a consumer-added layer with a bad source', async () => {
        const el = await fixture<TerraMap>(html`<terra-map></terra-map>`)
        const errorSpy = sinon.spy()
        el.addEventListener('terra-map-layer-error', errorSpy)

        const source = new VectorSource()
        const onSpy = sinon.spy(source, 'on')
        const customLayer = new VectorLayer({ source })
        el.addLayer(customLayer, { name: 'bad-layer' })

        expect(
            (onSpy.calledWith as unknown as (type: string) => boolean)(
                'tileloaderror'
            )
        ).to.be.true
        expect(
            (onSpy.calledWith as unknown as (type: string) => boolean)(
                'imageloaderror'
            )
        ).to.be.true
    })
})
