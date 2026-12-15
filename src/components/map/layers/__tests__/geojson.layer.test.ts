import { expect } from '@open-wc/testing'
import Feature from 'ol/Feature.js'
import LineString from 'ol/geom/LineString.js'
import Point from 'ol/geom/Point.js'
import Polygon from 'ol/geom/Polygon.js'
import sinon from 'sinon'
import {
    buildGeoJsonLayer,
    buildStyleFunction,
    layerRequiresAuthentication,
    resolveGeoJsonData,
} from '../geojson.layer.js'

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

afterEach(() => {
    sinon.restore()
})

describe('resolveGeoJsonData', () => {
    it('returns a plain object as-is', async () => {
        const result = await resolveGeoJsonData(POINT_FEATURE_COLLECTION)
        expect(result).to.equal(POINT_FEATURE_COLLECTION)
    })

    it('reads and parses a Blob', async () => {
        const blob = new Blob([JSON.stringify(POINT_FEATURE_COLLECTION)], {
            type: 'application/json',
        })
        const result = await resolveGeoJsonData(blob)
        expect(result).to.deep.equal(POINT_FEATURE_COLLECTION)
    })

    it('reads and parses a File', async () => {
        const file = new File(
            [JSON.stringify(POINT_FEATURE_COLLECTION)],
            'shapes.geojson',
            { type: 'application/json' }
        )
        const result = await resolveGeoJsonData(file)
        expect(result).to.deep.equal(POINT_FEATURE_COLLECTION)
    })

    it('fetches and parses a URL string', async () => {
        const fetchStub = sinon.stub(window, 'fetch').resolves(
            new Response(JSON.stringify(POINT_FEATURE_COLLECTION), {
                status: 200,
            })
        )

        const result = await resolveGeoJsonData('https://example.com/shapes.geojson')

        expect(result).to.deep.equal(POINT_FEATURE_COLLECTION)
        expect(fetchStub.calledOnce).to.be.true
        expect(fetchStub.firstCall.args[1]).to.be.undefined
    })

    it('attaches a bearer token header for Harmony URLs', async () => {
        const fetchStub = sinon.stub(window, 'fetch').resolves(
            new Response(JSON.stringify(POINT_FEATURE_COLLECTION), {
                status: 200,
            })
        )

        await resolveGeoJsonData(
            'https://harmony.earthdata.nasa.gov/shapes.geojson',
            {
                bearerToken: 'test-token',
            }
        )

        expect(fetchStub.firstCall.args[1]).to.deep.equal({
            headers: { Authorization: 'Bearer test-token' },
        })
    })

    it('does not attach a bearer token header for non-Harmony URLs', async () => {
        const fetchStub = sinon.stub(window, 'fetch').resolves(
            new Response(JSON.stringify(POINT_FEATURE_COLLECTION), {
                status: 200,
            })
        )

        await resolveGeoJsonData('https://example.com/shapes.geojson', {
            bearerToken: 'test-token',
        })

        expect(fetchStub.firstCall.args[1]).to.be.undefined
    })

    it('throws a clear error when the fetch response is not ok', async () => {
        sinon
            .stub(window, 'fetch')
            .resolves(new Response('not found', { status: 404 }))

        let error: Error | undefined
        try {
            await resolveGeoJsonData('https://example.com/missing.geojson')
        } catch (e) {
            error = e as Error
        }

        expect(error?.message).to.include('404')
    })

    it('throws a clear error for malformed JSON', async () => {
        sinon
            .stub(window, 'fetch')
            .resolves(new Response('not json', { status: 200 }))

        let error: Error | undefined
        try {
            await resolveGeoJsonData('https://example.com/bad.geojson')
        } catch (e) {
            error = e as Error
        }

        expect(error?.message).to.include('Failed to parse GeoJSON')
    })
})

describe('layerRequiresAuthentication', () => {
    it('is true for Harmony URL data', () => {
        expect(
            layerRequiresAuthentication({
                type: 'geojson',
                name: 'x',
                data: 'https://harmony.earthdata.nasa.gov/shapes.geojson',
            })
        ).to.be.true
    })

    it('is false for non-Harmony URL data', () => {
        expect(
            layerRequiresAuthentication({
                type: 'geojson',
                name: 'x',
                data: 'https://example.com/shapes.geojson',
            })
        ).to.be.false
    })

    it('is false for inline object data', () => {
        expect(
            layerRequiresAuthentication({
                type: 'geojson',
                name: 'x',
                data: POINT_FEATURE_COLLECTION,
            })
        ).to.be.false
    })
})

describe('buildStyleFunction', () => {
    function makePointFeature() {
        return new Feature({
            geometry: new Point([0, 0]),
            name: 'Test Point',
        })
    }

    it('applies a circle image style for point geometries', () => {
        const styleFn = buildStyleFunction({ fill: '#ec6210', radius: 9 })
        const feature = makePointFeature()
        const style = styleFn(feature, 1)

        expect(style).to.exist
        const image = (style as any).getImage()
        expect(image).to.exist
        expect(image.getRadius()).to.equal(9)
    })

    it('renders a text label from the given feature property', () => {
        const styleFn = buildStyleFunction({ label: 'name' })
        const feature = makePointFeature()
        const style = styleFn(feature, 1)

        expect((style as any).getText().getText()).to.equal('Test Point')
    })

    it('applies a stroke style for line geometries', () => {
        const styleFn = buildStyleFunction({ stroke: '#000', strokeWidth: 3 })
        const feature = new Feature({
            geometry: new LineString([
                [0, 0],
                [1, 1],
            ]),
        })
        const style = styleFn(feature, 1)

        expect((style as any).getStroke().getWidth()).to.equal(3)
    })

    it('applies fill and stroke styles for polygon geometries', () => {
        const styleFn = buildStyleFunction({ fill: '#fff', stroke: '#000' })
        const feature = new Feature({
            geometry: new Polygon([
                [
                    [0, 0],
                    [1, 0],
                    [1, 1],
                    [0, 0],
                ],
            ]),
        })
        const style = styleFn(feature, 1)

        expect((style as any).getFill()).to.exist
        expect((style as any).getStroke()).to.exist
    })

    it('applies a byGeometryType override on top of the base style', () => {
        const styleFn = buildStyleFunction({
            fill: '#000',
            stroke: '#000',
            byGeometryType: { Point: { fill: '#ec6210', radius: 12 } },
        })
        const feature = makePointFeature()
        const style = styleFn(feature, 1)
        const image = (style as any).getImage()

        expect(image.getRadius()).to.equal(12)
        expect(image.getFill().getColor()).to.equal('#ec6210')
    })

    it('falls back to the base style for geometry types without an override', () => {
        const styleFn = buildStyleFunction({
            stroke: '#000',
            strokeWidth: 2,
            byGeometryType: { Point: { radius: 20 } },
        })
        const feature = new Feature({
            geometry: new LineString([
                [0, 0],
                [1, 1],
            ]),
        })
        const style = styleFn(feature, 1)

        expect((style as any).getStroke().getWidth()).to.equal(2)
    })
})

describe('buildGeoJsonLayer', () => {
    it('builds a VectorLayer with the parsed features, reprojected to the view projection', async () => {
        const info = await buildGeoJsonLayer({
            type: 'geojson',
            name: 'cities',
            data: POINT_FEATURE_COLLECTION,
        })

        expect(info.featureCount).to.equal(1)
        expect(info.layer.getSource()?.getFeatures()).to.have.lengthOf(1)
        // reprojected from EPSG:4326 into the default EPSG:3857 view projection
        const [x, y] = info.layer
            .getSource()!
            .getFeatures()[0]
            .getGeometry()!
            .getCoordinates()
        expect(x).to.not.be.closeTo(-77.0369, 0.001)
        expect(y).to.not.be.closeTo(38.9072, 0.001)
    })

    it('keeps coordinates unprojected when dataProjection matches viewProjection', async () => {
        const info = await buildGeoJsonLayer(
            {
                type: 'geojson',
                name: 'cities',
                data: POINT_FEATURE_COLLECTION,
                dataProjection: 'EPSG:4326',
            },
            { viewProjection: 'EPSG:4326' }
        )

        const [x, y] = info.layer
            .getSource()!
            .getFeatures()[0]
            .getGeometry()!
            .getCoordinates()
        expect(x).to.be.closeTo(-77.0369, 0.0001)
        expect(y).to.be.closeTo(38.9072, 0.0001)
    })

    it('applies opacity when given', async () => {
        const info = await buildGeoJsonLayer({
            type: 'geojson',
            name: 'cities',
            data: POINT_FEATURE_COLLECTION,
            opacity: 0.5,
        })

        expect(info.layer.getOpacity()).to.equal(0.5)
    })

    it('applies a style function when a style config is given', async () => {
        const info = await buildGeoJsonLayer({
            type: 'geojson',
            name: 'cities',
            data: POINT_FEATURE_COLLECTION,
            style: { fill: '#ec6210' },
        })

        expect(info.layer.getStyleFunction()).to.exist
    })

    it("leaves OpenLayers' built-in default styling in place when no style config is given", async () => {
        const info = await buildGeoJsonLayer({
            type: 'geojson',
            name: 'cities',
            data: POINT_FEATURE_COLLECTION,
        })

        // OpenLayers' `VectorLayer` always reports a style function (falling
        // back to its own built-in default) - a config without `style` never
        // calls `setStyle()`, so this is the layer's untouched OL default,
        // not one `buildStyleFunction()` produced.
        expect(typeof info.layer.getStyle()).to.equal('function')
    })

    it('computes the source extent', async () => {
        const info = await buildGeoJsonLayer({
            type: 'geojson',
            name: 'cities',
            data: POINT_FEATURE_COLLECTION,
            dataProjection: 'EPSG:4326',
        })

        expect(info.extent).to.exist
    })

    it('rejects for malformed GeoJSON', async () => {
        let error: Error | undefined
        try {
            await buildGeoJsonLayer({
                type: 'geojson',
                name: 'cities',
                data: { type: 'NotAThing' },
            })
        } catch (e) {
            error = e as Error
        }

        expect(error).to.exist
    })
})
