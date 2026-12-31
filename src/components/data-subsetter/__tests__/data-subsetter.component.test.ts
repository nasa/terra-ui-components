import { elementUpdated, expect, fixture, html, waitUntil } from '@open-wc/testing'
import sinon from 'sinon'
import { harmonyApi } from '../../../apis/harmony.api.js'
import { authService } from '../../../auth/auth.service.js'
import { HarmonyRequestController } from '../../../controllers/harmony-request.controller.js'
import { HttpException } from '../../../exceptions/http.exception.js'
import { sharedQueryClient } from '../../../mixins/query-client.mixin.js'
import { LatLng } from '../../map/models/LatLng.js'
import { LatLngBounds } from '../../map/models/LatLngBounds.js'
import { MapEventType } from '../../map/type.js'
import '../data-subsetter.js'

const getAccordionContent = (el: any) => {
    const accordions = Array.from(
        el.shadowRoot?.querySelectorAll('terra-accordion') ?? []
    ) as Element[]

    const dimensionsAccordion = accordions.find(acc =>
        acc.textContent?.includes('Select Dimensions:')
    )

    return dimensionsAccordion?.querySelector('.accordion-content')
}

// Resolves to a fetch `Response` wrapping the given JSON body — same pattern used in
// browse-variables.test.ts / variable-combobox.test.ts for stubbing globalThis.fetch.
function okJson(body: unknown) {
    return Promise.resolve(
        new Response(JSON.stringify(body), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
        })
    )
}

/**
 * `collectionWithServices` is now a @state value derived by `CollectionController`
 * (see src/controllers/collection.controller.ts) from two real TanStack Query-backed
 * requests — CMR's UMM-C collection record and Harmony's capabilities endpoint — and
 * it gets unconditionally overwritten from that controller on every render cycle. So
 * rather than hand-assigning `el.collectionWithServices`, we stub `globalThis.fetch`
 * to serve the CMR/Harmony/Giovanni responses the controller's queries expect, then
 * drive the component by setting `el.collectionEntryId` and waiting for the real
 * pipeline to populate it.
 *
 * `caps` supplies everything `HarmonyCapabilitiesResponse` normally provides
 * (conceptId, shortName, summary, services, variables, etc.) and `collectionUmm`
 * supplies the CMR UMM-C fields that end up at `collectionWithServices.collection`.
 */
function stubCollectionFetch({
    collectionEntryId,
    caps,
    collectionUmm,
    cmrVariables = { hits: 0, items: [] },
    jobStatuses = {},
}: {
    collectionEntryId: string
    caps: Record<string, unknown> & { conceptId: string }
    collectionUmm: Record<string, unknown>
    cmrVariables?: { hits: number; items: unknown[] }
    /** Keyed by jobID, used to stub Harmony's `jobs/{jobID}` status-polling endpoint */
    jobStatuses?: Record<string, Record<string, unknown>>
}) {
    const cmrCollectionResponse = {
        hits: 1,
        items: [
            {
                meta: {
                    'concept-id': caps.conceptId,
                    'native-id': collectionEntryId,
                    'provider-id': 'TEST_PROVIDER',
                },
                umm: collectionUmm,
            },
        ],
    }

    return sinon.stub(globalThis, 'fetch').callsFake((input: any) => {
        const url = typeof input === 'string' ? input : (input?.url ?? String(input))

        if (url.includes('collections.umm_json')) {
            if (!url.includes('entry_id=') && !url.includes('concept-id=')) {
                return okJson({ hits: 0, items: [] })
            }
            return okJson(cmrCollectionResponse)
        }
        if (url.includes('variables.umm_json')) {
            return okJson(cmrVariables)
        }
        if (url.includes('granules.umm_json')) {
            // backs the CMR sampling query (first/last granule dates); not asserted
            // on in these tests, so a benign empty response is enough
            return okJson({ hits: 0, items: [] })
        }
        if (url.includes('/capabilities')) {
            return okJson(caps)
        }
        const jobsMatch = url.match(/\/jobs\/([^/?]+)/)
        if (jobsMatch && jobStatuses[jobsMatch[1]]) {
            return okJson(jobStatuses[jobsMatch[1]])
        }
        if (url.includes('configured-variables')) {
            // Giovanni's configured-variables query is always enabled regardless of
            // collection; none of these tests exercise Giovanni-specific behavior
            return okJson({ configured_variables: [] })
        }

        // benign fallback (e.g. GES DISC collection metadata) so nothing throws
        return okJson({})
    })
}

describe('<terra-data-subsetter> dimension intersection support', () => {
    afterEach(() => {
        sinon.restore()
    })

    const baseCaps = {
        summary: {
            subsetting: {
                bbox: false,
                dimension: true,
                shape: false,
                temporal: false,
                variable: true,
            },
            reprojection: {
                supported: false,
                supportedProjections: [],
                interpolationMethods: [],
            },
            averaging: { time: false, area: false },
            concatenation: false,
            outputFormats: [],
        },
        capabilitiesVersion: '1',
        configuredOutputFormats: [],
        services: [],
        variables: [],
    }

    const baseCollectionUmm = {
        ShortName: 'S1',
        Version: '1',
        EntryTitle: 'Test',
        SpatialExtent: {
            GranuleSpatialRepresentation: 'N/A',
            HorizontalSpatialDomain: {
                Geometry: {
                    CoordinateSystem: 'EPSG:4326',
                    BoundingRectangles: {
                        WestBoundingCoordinate: 0,
                        NorthBoundingCoordinate: 0,
                        EastBoundingCoordinate: 0,
                        SouthBoundingCoordinate: 0,
                    },
                },
            },
        },
        TemporalExtents: [],
    }

    it('renders common dimensions for all available variables when no variable selected', async () => {
        stubCollectionFetch({
            collectionEntryId: 'S1_1',
            caps: { ...baseCaps, conceptId: 'C1', shortName: 'S1' },
            collectionUmm: baseCollectionUmm,
            cmrVariables: {
                hits: 2,
                items: [
                    {
                        umm: {
                            Name: 'var1',
                            Dimensions: [
                                { Name: 'DimA', Size: 5, Type: 'OTHER' },
                                {
                                    Name: 'time',
                                    Size: 10,
                                    Type: 'TIME_DIMENSION',
                                },
                            ],
                        },
                    },
                    {
                        umm: {
                            Name: 'var2',
                            Dimensions: [
                                { Name: 'DimA', Size: 5, Type: 'OTHER' },
                                {
                                    Name: 'lat',
                                    Size: 180,
                                    Type: 'LATITUDE_DIMENSION',
                                },
                            ],
                        },
                    },
                ],
            },
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        el.dataAccessMode = 'subset'
        el.features = 'dimension-subset'
        el.collectionEntryId = 'S1_1'

        await waitUntil(
            () => Boolean(el.collectionWithServices),
            'expected collectionWithServices to be populated by CollectionController',
            { timeout: 3000 }
        )
        await waitUntil(
            () => Boolean(getAccordionContent(el)?.textContent?.includes('DimA')),
            'expected the dimensions accordion to render',
            { timeout: 3000 }
        )

        const accordionContent = getAccordionContent(el)

        expect(el.shadowRoot?.textContent).to.include('Select Dimensions:')
        expect(accordionContent?.textContent).to.include('DimA')
        expect(accordionContent?.textContent).to.not.include('time')
        expect(accordionContent?.textContent).to.not.include('lat')
    })

    it('shows union dimensions when one selected variable has no dimensions', async () => {
        stubCollectionFetch({
            collectionEntryId: 'S2_1',
            caps: { ...baseCaps, conceptId: 'C2', shortName: 'S1' },
            collectionUmm: baseCollectionUmm,
            cmrVariables: {
                hits: 2,
                items: [
                    {
                        umm: {
                            Name: 'var1',
                            Dimensions: [],
                        },
                    },
                    {
                        umm: {
                            Name: 'var2',
                            Dimensions: [{ Name: 'DimA', Size: 4, Type: 'OTHER' }],
                        },
                    },
                ],
            },
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        el.dataAccessMode = 'subset'
        el.features = 'dimension-subset'
        el.collectionEntryId = 'S2_1'

        await waitUntil(
            () => Boolean(el.collectionWithServices),
            'expected collectionWithServices to be populated by CollectionController',
            { timeout: 3000 }
        )

        el.selectedVariables = [
            { name: 'var1', href: '', conceptId: 'C1' },
            { name: 'var2', href: '', conceptId: 'C2' },
        ]

        await waitUntil(
            () => Boolean(getAccordionContent(el)?.textContent?.includes('DimA')),
            'expected the dimensions accordion to render',
            { timeout: 3000 }
        )

        const accordionContent = getAccordionContent(el)

        expect(el.shadowRoot?.textContent).to.include('Select Dimensions:')
        expect(accordionContent?.textContent).to.include('DimA')
    })

    it('renders only common dimensions and excludes time/lat/lon', async () => {
        stubCollectionFetch({
            collectionEntryId: 'S3_1',
            caps: { ...baseCaps, conceptId: 'C3', shortName: 'S1' },
            collectionUmm: baseCollectionUmm,
            cmrVariables: {
                hits: 2,
                items: [
                    {
                        umm: {
                            Name: 'var1',
                            Dimensions: [
                                { Name: 'DimA', Size: 4, Type: 'OTHER' },
                                {
                                    Name: 'time',
                                    Size: 10,
                                    Type: 'TIME_DIMENSION',
                                },
                            ],
                        },
                    },
                    {
                        umm: {
                            Name: 'var2',
                            Dimensions: [
                                { Name: 'DimA', Size: 4, Type: 'OTHER' },
                                {
                                    Name: 'lat',
                                    Size: 180,
                                    Type: 'LATITUDE_DIMENSION',
                                },
                            ],
                        },
                    },
                ],
            },
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        el.dataAccessMode = 'subset'
        el.features = 'dimension-subset'
        el.collectionEntryId = 'S3_1'

        await waitUntil(
            () => Boolean(el.collectionWithServices),
            'expected collectionWithServices to be populated by CollectionController',
            { timeout: 3000 }
        )

        el.selectedVariables = [
            { name: 'var1', href: '', conceptId: 'C1' },
            { name: 'var2', href: '', conceptId: 'C2' },
        ]

        await waitUntil(
            () => Boolean(getAccordionContent(el)?.textContent?.includes('DimA')),
            'expected the dimensions accordion to render',
            { timeout: 3000 }
        )

        const accordionContent = getAccordionContent(el)

        expect(el.shadowRoot?.textContent).to.include('Select Dimensions:')
        expect(accordionContent?.textContent).to.include('DimA')
        expect(accordionContent?.textContent).to.not.include('time')
        expect(accordionContent?.textContent).to.not.include('lat')

        const slider = accordionContent?.querySelector('terra-slider')
        expect(slider).to.exist
        expect((slider as any)?.max).to.equal(4)
        expect((slider as any)?.min).to.equal(1)
    })
})

describe('<terra-data-subsetter> harmony request errors', () => {
    afterEach(() => {
        sinon.restore()
    })

    it('shows Harmony validation errors on the Results view when job creation fails', async () => {
        const originalStartJob = HarmonyRequestController.prototype.startJob

        HarmonyRequestController.prototype.startJob = (async () => {
            throw new HttpException({
                status: 400,
                message: 'Error: No matching granules found.',
            })
        }) as typeof HarmonyRequestController.prototype.startJob

        stubCollectionFetch({
            collectionEntryId: 'S4_1',
            caps: {
                conceptId: 'C123',
                shortName: 'S1',
                summary: {
                    subsetting: {
                        bbox: false,
                        dimension: false,
                        shape: false,
                        temporal: false,
                        variable: true,
                    },
                    reprojection: {
                        supported: false,
                        supportedProjections: [],
                        interpolationMethods: [],
                    },
                    averaging: { time: false, area: false },
                    concatenation: false,
                    outputFormats: [],
                },
                services: [{ name: 'harmony', href: '', capabilities: {} }],
                variables: [
                    {
                        conceptId: 'V1',
                        name: 'Variable 1',
                        href: '',
                    },
                ],
            },
            collectionUmm: {
                EntryTitle: 'Test Collection',
                ShortName: 'S1',
                Version: '1',
                TemporalExtents: [],
                SpatialExtent: {},
            },
        })

        try {
            const el: any = await fixture(
                html`<terra-data-subsetter></terra-data-subsetter>`
            )

            el.dataAccessMode = 'subset'
            el.collectionEntryId = 'S4_1'

            await waitUntil(
                () => Boolean(el.collectionWithServices),
                'expected collectionWithServices to be populated by CollectionController',
                { timeout: 3000 }
            )
            await elementUpdated(el)

            const getDataButton = Array.from(
                el.shadowRoot?.querySelectorAll('button') ?? []
            ).find(button => button.textContent?.trim() === 'Get Data') as
                | HTMLButtonElement
                | undefined

            expect(getDataButton).to.exist
            getDataButton?.click()

            await waitUntil(() => Boolean(el.harmonyRequestError))
            await elementUpdated(el)

            await waitUntil(() =>
                Boolean(el.shadowRoot?.textContent?.includes('Results:'))
            )

            // the error message is rendered across multiple text nodes (it wraps a
            // clickable "expanding your search" link), so normalize whitespace before
            // comparing rather than relying on exact substring matching
            const normalizeWhitespace = (text?: string | null) =>
                (text ?? '').replace(/\s+/g, ' ').trim()

            const errorAlert = Array.from(
                el.shadowRoot?.querySelectorAll('terra-alert') ?? []
            ).find((alert: any) =>
                normalizeWhitespace(alert.textContent).includes(
                    'No matching granules were found for your subset request. Please try expanding your search'
                )
            )

            expect(errorAlert).to.exist
            expect(el.shadowRoot?.textContent).to.not.include(
                'No matching granules found.'
            )
        } finally {
            HarmonyRequestController.prototype.startJob = originalStartJob
        }
    })
})

describe('<terra-data-subsetter> anonymous access limiting', () => {
    afterEach(() => {
        sinon.restore()
    })

    const caps = {
        conceptId: 'C123',
        shortName: 'S1',
        summary: {
            subsetting: {
                bbox: false,
                dimension: false,
                shape: false,
                temporal: false,
                variable: true,
            },
            reprojection: {
                supported: false,
                supportedProjections: [],
                interpolationMethods: [],
            },
            averaging: { time: false, area: false },
            concatenation: false,
            outputFormats: [],
        },
        services: [{ name: 'harmony', href: '', capabilities: {} }],
        variables: [
            {
                conceptId: 'V1',
                name: 'Variable 1',
                href: '',
            },
        ],
    }

    const collectionUmm = {
        EntryTitle: 'Test Collection',
        ShortName: 'S1',
        Version: '1',
        TemporalExtents: [],
        SpatialExtent: {},
    }

    async function submitAndCaptureRequest(setup?: (el: any) => void) {
        let capturedHarmonyRequest: any
        const originalStartJob = HarmonyRequestController.prototype.startJob

        HarmonyRequestController.prototype.startJob = (async (variables: any) => {
            capturedHarmonyRequest = variables.harmonyRequest
            throw new HttpException({ status: 400, message: 'stop' })
        }) as typeof HarmonyRequestController.prototype.startJob

        stubCollectionFetch({
            collectionEntryId: 'S4_1',
            caps,
            collectionUmm,
        })

        try {
            const el: any = await fixture(
                html`<terra-data-subsetter></terra-data-subsetter>`
            )

            el.dataAccessMode = 'subset'
            el.collectionEntryId = 'S4_1'

            await waitUntil(
                () => Boolean(el.collectionWithServices),
                'expected collectionWithServices to be populated by CollectionController',
                { timeout: 3000 }
            )

            setup?.(el)
            await elementUpdated(el)

            const getDataButton = Array.from(
                el.shadowRoot?.querySelectorAll('button') ?? []
            ).find(button => button.textContent?.trim() === 'Get Data') as
                | HTMLButtonElement
                | undefined

            expect(getDataButton).to.exist
            getDataButton?.click()

            await waitUntil(() => Boolean(capturedHarmonyRequest))

            return capturedHarmonyRequest
        } finally {
            HarmonyRequestController.prototype.startJob = originalStartJob
        }
    }

    it('caps results at 10 links (maxResults=10) when the user is logged out', async () => {
        sinon.stub(authService, 'getState').returns({
            user: null,
            token: null,
            isLoading: false,
            error: null,
        })

        const harmonyRequest = await submitAndCaptureRequest()

        expect(harmonyRequest.params).to.include('maxResults=10')
    })

    it('does not cap results when the user is logged in', async () => {
        sinon.stub(authService, 'getState').returns({
            user: { uid: 'test-user', first_name: 'Test', last_name: 'User' },
            token: 'test-token',
            isLoading: false,
            error: null,
        })

        const harmonyRequest = await submitAndCaptureRequest()

        expect(harmonyRequest.params).to.not.include('maxResults')
    })

    it('omits average=area for a text/csv request when the spatial selection is a point', async () => {
        sinon.stub(authService, 'getState').returns({
            user: null,
            token: null,
            isLoading: false,
            error: null,
        })

        const harmonyRequest = await submitAndCaptureRequest(el => {
            el.selectedFormat = { key: 'text/csv', isGiovanniFormat: true }
            el.selectedVariables = [{ conceptId: 'V1', name: 'Variable 1' }]
            el.spatialSelection = new LatLng(10, 20)
        })

        expect(harmonyRequest.params).to.not.include('average')
    })

    it('adds average=area for a text/csv request when the spatial selection is an area', async () => {
        sinon.stub(authService, 'getState').returns({
            user: null,
            token: null,
            isLoading: false,
            error: null,
        })

        const harmonyRequest = await submitAndCaptureRequest(el => {
            el.selectedFormat = { key: 'text/csv', isGiovanniFormat: true }
            el.selectedVariables = [{ conceptId: 'V1', name: 'Variable 1' }]
            el.spatialSelection = new LatLngBounds([-10, -10, 10, 10])
        })

        expect(harmonyRequest.params).to.include('average=area')
    })

    it('treats a bounding box with no area as a point request (Bugzilla #56334)', async () => {
        sinon.stub(authService, 'getState').returns({
            user: null,
            token: null,
            isLoading: false,
            error: null,
        })

        const harmonyRequest = await submitAndCaptureRequest(el => {
            el.selectedFormat = { key: 'text/csv', isGiovanniFormat: true }
            el.selectedVariables = [{ conceptId: 'V1', name: 'Variable 1' }]
            // north=south, east=west — no area, should be normalized to a point by
            // the spatial picker's terra-map-change BBOX handler
            el.spatialPicker.dispatchEvent(
                new CustomEvent('terra-map-change', {
                    detail: {
                        type: MapEventType.BBOX,
                        bounds: new LatLngBounds([62, 5, 62, 5]),
                    },
                    bubbles: true,
                    composed: true,
                })
            )
        })

        expect(harmonyRequest.params).to.include('point=62%2C5')
        expect(harmonyRequest.params).to.not.include('average')
        expect(harmonyRequest.params).to.not.include('subset=lat')
        expect(harmonyRequest.params).to.not.include('subset=lon')
    })
})

describe('<terra-data-subsetter> spatial picker options reflect the selected service capabilities', () => {
    afterEach(() => {
        sinon.restore()
    })

    // A collection served by two Harmony services with different real spatial
    // subsetting support: a point-only Giovanni time series service (no bbox, no
    // shape) and a Giovanni averaging service (bbox, no shape). The collection-wide
    // `summary.subsetting.bbox`/`shape` would mask this (bbox is force-set `true` for
    // CMR query performance; shape is an aggregate OR across all services), so the
    // spatial picker options must instead be derived from whichever service backs the
    // currently selected output format.
    const caps = {
        conceptId: 'C123',
        shortName: 'S1',
        summary: {
            subsetting: {
                bbox: true, // forced true regardless of real service support
                dimension: false,
                shape: false,
                temporal: true,
                variable: true,
            },
            reprojection: {
                supported: false,
                supportedProjections: [],
                interpolationMethods: [],
            },
            averaging: { time: true, area: true },
            concatenation: false,
            outputFormats: ['text/csv', 'image/tiff'],
        },
        services: [
            {
                name: 'giovanni-time-series-adapter',
                href: '',
                capabilities: {
                    subsetting: { temporal: true, variable: true },
                    outputFormats: ['text/csv'],
                },
            },
            {
                name: 'giovanni-averaging-service',
                href: '',
                capabilities: {
                    subsetting: { bbox: true, temporal: true, variable: true },
                    averaging: { time: true, area: true },
                    outputFormats: ['text/csv', 'image/tiff'],
                },
            },
        ],
        variables: [{ conceptId: 'V1', name: 'Variable 1', href: '' }],
    }

    const collectionUmm = {
        EntryTitle: 'Test Collection',
        ShortName: 'S1',
        Version: '1',
        TemporalExtents: [],
        SpatialExtent: {},
    }

    async function fixtureWithServices() {
        stubCollectionFetch({ collectionEntryId: 'S1_1', caps, collectionUmm })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )
        el.dataAccessMode = 'subset'
        el.collectionEntryId = 'S1_1'

        await waitUntil(
            () => Boolean(el.collectionWithServices),
            'expected collectionWithServices to be populated by CollectionController',
            { timeout: 3000 }
        )

        return el
    }

    function findFormat(el: any, labelIncludes: string) {
        return el.collectionWithServices.configuredOutputFormats.find((format: any) =>
            format.label.includes(labelIncludes)
        )
    }

    it('hides the bounding-box and shape options for a point-only Giovanni time series service', async () => {
        const el = await fixtureWithServices()

        el.selectedFormat = findFormat(el, 'point-based time series')
        await elementUpdated(el)

        expect(el.spatialPicker.showBoundingBoxSelection).to.be.false
        expect(el.spatialPicker.hasShapeSelector).to.be.false
        expect(el.spatialPicker.showPolygonSelection).to.be.false
    })

    it('shows the bounding-box option for a Giovanni averaging service, unlike the forced collection-wide summary would otherwise hide', async () => {
        const el = await fixtureWithServices()

        el.selectedFormat = findFormat(el, 'area-averaged time series')
        await elementUpdated(el)

        expect(el.spatialPicker.showBoundingBoxSelection).to.be.true
        expect(el.spatialPicker.hasShapeSelector).to.be.false
    })

    it('clears a spatial selection that is no longer valid after switching to a service that cannot support it', async () => {
        const el = await fixtureWithServices()

        el.selectedFormat = findFormat(el, 'area-averaged time series')
        await elementUpdated(el)
        el.spatialSelection = new LatLngBounds([-10, -10, 10, 10])
        await elementUpdated(el)

        // switching to the point-only service should drop the now-unsupported bbox selection
        el.selectedFormat = findFormat(el, 'point-based time series')
        await elementUpdated(el)

        expect(el.spatialSelection).to.be.undefined
    })
})

describe('<terra-data-subsetter> duplicate submission prevention', () => {
    afterEach(() => {
        sinon.restore()
    })

    const caps = {
        conceptId: 'C123',
        shortName: 'S1',
        summary: {
            subsetting: {
                bbox: false,
                dimension: false,
                shape: false,
                temporal: false,
                variable: true,
            },
            reprojection: {
                supported: false,
                supportedProjections: [],
                interpolationMethods: [],
            },
            averaging: { time: false, area: false },
            concatenation: false,
            outputFormats: [],
        },
        services: [{ name: 'harmony', href: '', capabilities: {} }],
        variables: [
            {
                conceptId: 'V1',
                name: 'Variable 1',
                href: '',
            },
        ],
    }

    const collectionUmm = {
        EntryTitle: 'Test Collection',
        ShortName: 'S1',
        Version: '1',
        TemporalExtents: [],
        SpatialExtent: {},
    }

    it('ignores rapid duplicate clicks on "Get Data" while a request is in flight', async () => {
        let startJobCallCount = 0
        let resolveStartJob: (job: { jobID: string }) => void = () => {}
        const originalStartJob = HarmonyRequestController.prototype.startJob

        HarmonyRequestController.prototype.startJob = (async () => {
            startJobCallCount++
            return new Promise(resolve => {
                resolveStartJob = resolve
            })
        }) as typeof HarmonyRequestController.prototype.startJob

        stubCollectionFetch({
            collectionEntryId: 'S4_1',
            caps,
            collectionUmm,
        })

        try {
            const el: any = await fixture(
                html`<terra-data-subsetter></terra-data-subsetter>`
            )

            el.dataAccessMode = 'subset'
            el.collectionEntryId = 'S4_1'

            await waitUntil(
                () => Boolean(el.collectionWithServices),
                'expected collectionWithServices to be populated by CollectionController',
                { timeout: 3000 }
            )
            await elementUpdated(el)

            const getDataButton = () =>
                Array.from(el.shadowRoot?.querySelectorAll('button') ?? []).find(
                    (button: any) => button.textContent?.trim().startsWith('Get Data')
                ) as HTMLButtonElement | undefined

            const button = getDataButton()
            expect(button).to.exist

            // simulate a rapid succession of clicks (e.g. an impatient double-click)
            // before the first request has a chance to resolve
            button?.click()
            button?.click()
            button?.click()

            await waitUntil(() => startJobCallCount > 0)

            expect(startJobCallCount).to.equal(1)
            expect(el.isSubmittingRequest).to.be.true

            resolveStartJob({ jobID: 'job-1' })

            await waitUntil(() => !el.isSubmittingRequest)
        } finally {
            HarmonyRequestController.prototype.startJob = originalStartJob
        }
    })
})

describe('<terra-data-subsetter> recent date range default', () => {
    beforeEach(() => {
        sharedQueryClient.clear()
    })

    afterEach(() => {
        sinon.restore()
    })

    const caps = {
        conceptId: 'C123',
        shortName: 'S1',
        summary: {
            subsetting: {
                bbox: false,
                dimension: false,
                shape: false,
                temporal: false,
                variable: true,
            },
            reprojection: {
                supported: false,
                supportedProjections: [],
                interpolationMethods: [],
            },
            averaging: { time: false, area: false },
            concatenation: false,
            outputFormats: [],
        },
        services: [{ name: 'harmony', href: '', capabilities: {} }],
        variables: [
            {
                conceptId: 'V1',
                name: 'Variable 1',
                href: '',
            },
        ],
    }

    const collectionUmm = {
        EntryTitle: 'Test Collection',
        ShortName: 'S1',
        Version: '1',
        TemporalExtents: [],
        SpatialExtent: {},
    }

    const firstGranuleDate = '2000-01-01T00:00:00.000Z'
    const lastGranuleDate = '2020-01-01T00:00:00.000Z'

    let uniqueIdCounter = 0

    // Like stubCollectionFetch, but also backs the granule sampling query with a
    // controllable first/last granule date and puts `granuleCount` on the CMR
    // collection meta, since both drive #getDefaultRecentDateRange's cadence math.
    function stubCollectionFetchWithGranules(
        granuleCount: number,
        collectionEntryId: string
    ) {
        const cmrCollectionResponse = {
            hits: 1,
            items: [
                {
                    meta: {
                        'concept-id': caps.conceptId,
                        'native-id': collectionEntryId,
                        'provider-id': 'TEST_PROVIDER',
                        'granule-count': granuleCount,
                    },
                    umm: collectionUmm,
                },
            ],
        }

        const granuleResponse = (date: string) => ({
            hits: granuleCount,
            items: [
                {
                    umm: {
                        TemporalExtent: {
                            RangeDateTime: { BeginningDateTime: date },
                        },
                    },
                },
            ],
        })

        return sinon.stub(globalThis, 'fetch').callsFake((input: any) => {
            const url =
                typeof input === 'string' ? input : (input?.url ?? String(input))

            if (url.includes('collections.umm_json')) {
                if (!url.includes('entry_id=') && !url.includes('concept-id=')) {
                    return okJson({ hits: 0, items: [] })
                }
                return okJson(cmrCollectionResponse)
            }
            if (url.includes('variables.umm_json')) {
                return okJson({ hits: 0, items: [] })
            }
            if (url.includes('granules.umm_json')) {
                // ascending sort_key ("+startDate", percent-encoded as %2BstartDate)
                // fetches the first/earliest granule; descending ("-startDate")
                // fetches the last/latest granule
                const isDescending = url.includes('-startDate')
                return okJson(
                    granuleResponse(isDescending ? lastGranuleDate : firstGranuleDate)
                )
            }
            if (url.includes('/capabilities')) {
                return okJson(caps)
            }
            if (url.includes('configured-variables')) {
                return okJson({ configured_variables: [] })
            }

            return okJson({})
        })
    }

    async function loadWithGranuleCount(granuleCount: number) {
        const collectionEntryId = `S4_1_${uniqueIdCounter++}`
        stubCollectionFetchWithGranules(granuleCount, collectionEntryId)

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )
        el.dataAccessMode = 'subset'
        el.collectionEntryId = collectionEntryId

        await waitUntil(
            () =>
                Boolean(el.granuleMinDate) &&
                Boolean(el.granuleMaxDate) &&
                Boolean(el.collectionWithServices),
            'expected granule sampling dates and collection capabilities to be populated',
            { timeout: 3000 }
        )
        await elementUpdated(el)

        return el
    }

    it('defaults to a ~30-day recent window for a high-cadence (daily) collection', async () => {
        // one granule per day across the full 2000-01-01..2020-01-01 range
        const el = await loadWithGranuleCount(7306)

        expect(el.selectedDateRange.endDate).to.equal('2020-01-01')
        expect(el.selectedDateRange.startDate).to.equal('2019-12-03')
    })

    it('widens the default window for a low-cadence (monthly) collection so it covers multiple granules', async () => {
        // ~monthly cadence across the same 20-year range
        const el = await loadWithGranuleCount(240)

        expect(el.selectedDateRange.endDate).to.equal('2020-01-01')

        const days =
            (new Date(el.selectedDateRange.endDate).getTime() -
                new Date(el.selectedDateRange.startDate).getTime()) /
            (1000 * 60 * 60 * 24)

        // should be noticeably wider than the 30-day floor (a few months, to
        // cover several granules) but much narrower than the full 20-year range
        expect(days).to.be.greaterThan(60)
        expect(days).to.be.lessThan(150)
    })

    it('falls back to the full range when the collection has no usable granule count', async () => {
        const el = await loadWithGranuleCount(0)

        expect(el.selectedDateRange.startDate).to.equal('2000-01-01')
        expect(el.selectedDateRange.endDate).to.equal('2020-01-01')
    })

    it('restores the recent default window (not the full range) when the date range Reset button is clicked', async () => {
        const el = await loadWithGranuleCount(7306)

        // simulate the user having changed the date range away from the default
        el.selectedDateRange = {
            startDate: '2005-06-01',
            endDate: '2005-06-15',
        }
        await elementUpdated(el)

        const dateRangeResetButton = Array.from(
            el.shadowRoot?.querySelectorAll('.reset-btn') ?? []
        ).find((button: any) =>
            button
                .closest('terra-accordion')
                ?.textContent?.includes('Refine Date Range')
        ) as HTMLButtonElement | undefined

        expect(dateRangeResetButton).to.exist
        dateRangeResetButton?.click()
        await elementUpdated(el)

        // should go back to the ~30-day recent default, not the full
        // 2000-01-01..2020-01-01 collection extent
        expect(el.selectedDateRange.endDate).to.equal('2020-01-01')
        expect(el.selectedDateRange.startDate).to.equal('2019-12-03')
    })

    it('restores the recent default window when "Reset All" is clicked', async () => {
        const el = await loadWithGranuleCount(7306)

        el.selectedDateRange = {
            startDate: '2005-06-01',
            endDate: '2005-06-15',
        }
        await elementUpdated(el)

        const resetAllButton = Array.from(
            el.shadowRoot?.querySelectorAll('button') ?? []
        ).find(button => button.textContent?.trim() === 'Reset All') as
            | HTMLButtonElement
            | undefined

        expect(resetAllButton).to.exist
        resetAllButton?.click()
        await elementUpdated(el)

        expect(el.selectedDateRange.endDate).to.equal('2020-01-01')
        expect(el.selectedDateRange.startDate).to.equal('2019-12-03')
    })
})

describe('<terra-data-subsetter> paused job handling', () => {
    afterEach(() => {
        sinon.restore()
    })

    const caps = {
        conceptId: 'C123',
        shortName: 'S1',
        summary: {
            subsetting: {
                bbox: false,
                dimension: false,
                shape: false,
                temporal: false,
                variable: true,
            },
            reprojection: {
                supported: false,
                supportedProjections: [],
                interpolationMethods: [],
            },
            averaging: { time: false, area: false },
            concatenation: false,
            outputFormats: [],
        },
        services: [{ name: 'harmony', href: '', capabilities: {} }],
        variables: [
            {
                conceptId: 'V1',
                name: 'Variable 1',
                href: '',
            },
        ],
    }

    const collectionUmm = {
        EntryTitle: 'Test Collection',
        ShortName: 'S1',
        Version: '1',
        TemporalExtents: [],
        SpatialExtent: {},
    }

    const pausedJobStatus = {
        jobID: 'job-paused',
        status: 'paused',
        message: 'The job is paused and may be resumed using the provided link.',
        progress: 15,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        dataExpiration: '',
        request: '',
        numInputGranules: 100,
        links: [],
    }

    async function startPausedJob() {
        const originalStartJob = HarmonyRequestController.prototype.startJob

        HarmonyRequestController.prototype.startJob = (async () => {
            return { jobID: 'job-paused' } as any
        }) as typeof HarmonyRequestController.prototype.startJob

        stubCollectionFetch({
            collectionEntryId: 'S4_1',
            caps,
            collectionUmm,
            jobStatuses: { 'job-paused': pausedJobStatus },
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        try {
            el.dataAccessMode = 'subset'
            el.collectionEntryId = 'S4_1'

            await waitUntil(
                () => Boolean(el.collectionWithServices),
                'expected collectionWithServices to be populated by CollectionController',
                { timeout: 3000 }
            )
            await elementUpdated(el)

            const getDataButton = Array.from(
                el.shadowRoot?.querySelectorAll('button') ?? []
            ).find(button => button.textContent?.trim() === 'Get Data') as
                | HTMLButtonElement
                | undefined

            expect(getDataButton).to.exist
            getDataButton?.click()

            await waitUntil(
                () => el.shadowRoot?.textContent?.includes('Paused for review'),
                'expected the job status section to show the paused status',
                { timeout: 3000 }
            )
            await elementUpdated(el)
        } finally {
            HarmonyRequestController.prototype.startJob = originalStartJob
        }

        return el
    }

    it('shows the paused message and Resume / Cancel buttons when a job is paused', async () => {
        const el = await startPausedJob()

        const alertText = Array.from(
            el.shadowRoot?.querySelectorAll('terra-alert') ?? []
        )
            .map((alert: any) => alert.textContent)
            .join(' ')
            .replace(/\s+/g, ' ')

        expect(alertText).to.include(
            'This is a large request, so processing paused after the first few files so you can review the results.'
        )

        const buttons = Array.from(
            el.shadowRoot?.querySelectorAll('button') ?? []
        ) as HTMLButtonElement[]

        expect(buttons.some(button => button.textContent?.trim() === 'Resume')).to.be
            .true
        expect(buttons.some(button => button.textContent?.trim() === 'Cancel')).to.be
            .true
    })

    it('calls HarmonyRequestController.resumeJob with the job ID when Resume Job is clicked', async () => {
        const el = await startPausedJob()

        const originalResumeJob = HarmonyRequestController.prototype.resumeJob
        let resumeJobArgs: any

        HarmonyRequestController.prototype.resumeJob = (async (options: any) => {
            resumeJobArgs = options
            return pausedJobStatus
        }) as typeof HarmonyRequestController.prototype.resumeJob

        try {
            const resumeButton = Array.from(
                el.shadowRoot?.querySelectorAll('button') ?? []
            ).find(button => button.textContent?.trim() === 'Resume') as
                | HTMLButtonElement
                | undefined

            expect(resumeButton).to.exist
            resumeButton?.click()

            await waitUntil(() => Boolean(resumeJobArgs))

            expect(resumeJobArgs.jobId).to.equal('job-paused')
        } finally {
            HarmonyRequestController.prototype.resumeJob = originalResumeJob
        }
    })
})

describe('<terra-data-subsetter> output format priority ordering and default selection', () => {
    afterEach(() => {
        sinon.restore()
        sharedQueryClient.clear()
    })

    const baseCollectionUmm = {
        ShortName: 'FMT',
        Version: '1',
        EntryTitle: 'Format Test Collection',
        SpatialExtent: {
            GranuleSpatialRepresentation: 'CARTESIAN',
            HorizontalSpatialDomain: {
                Geometry: {
                    CoordinateSystem: 'CARTESIAN',
                    BoundingRectangles: [
                        {
                            WestBoundingCoordinate: -180,
                            NorthBoundingCoordinate: 90,
                            EastBoundingCoordinate: 180,
                            SouthBoundingCoordinate: -90,
                        },
                    ],
                },
            },
        },
        TemporalExtents: [
            {
                EndsAtPresentFlag: false,
                RangeDateTimes: [
                    {
                        BeginningDateTime: '2020-01-01T00:00:00.000Z',
                        EndingDateTime: '2020-01-10T00:00:00.000Z',
                    },
                ],
            },
        ],
    }

    it('orders OPeNDAP first, NetCDF second, and remaining formats after, selecting OPeNDAP by default', async () => {
        stubCollectionFetch({
            collectionEntryId: 'FMT_1',
            caps: {
                conceptId: 'C-FMT-1',
                shortName: 'FMT',
                capabilitiesVersion: '3',
                summary: {
                    subsetting: {
                        bbox: true,
                        dimension: false,
                        shape: false,
                        temporal: true,
                        variable: true,
                    },
                    reprojection: {
                        supported: false,
                        supportedProjections: [],
                        interpolationMethods: [],
                    },
                    averaging: { time: false, area: false },
                    concatenation: false,
                    outputFormats: [
                        'text/csv',
                        'image/tiff',
                        'application/x-netcdf4',
                        'application/x-netcdf4;profile=opendap_url',
                    ],
                },
                services: [
                    {
                        name: 'harmony-service',
                        href: 'https://harmony.earthdata.nasa.gov/service',
                        capabilities: {
                            subsetting: {
                                bbox: true,
                                variable: true,
                                multipleVariables: true,
                            },
                            outputFormats: [
                                'text/csv',
                                'image/tiff',
                                'application/x-netcdf4',
                                'application/x-netcdf4;profile=opendap_url',
                            ],
                        },
                    },
                ],
                variables: [],
                configuredOutputFormats: [],
            },
            collectionUmm: baseCollectionUmm,
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )
        el.dataAccessMode = 'subset'
        el.collectionEntryId = 'FMT_1'

        await waitUntil(
            () => Boolean(el.collectionWithServices),
            'expected collectionWithServices to be populated',
            { timeout: 3000 }
        )

        const formatKeys = el.collectionWithServices.configuredOutputFormats.map(
            (f: any) => f.key
        )

        expect(formatKeys).to.deep.equal([
            'application/x-netcdf4;profile=opendap_url',
            'application/netcdf',
            'text/csv',
            'image/tiff',
        ])

        expect(el.selectedFormat.key).to.equal(
            'application/x-netcdf4;profile=opendap_url'
        )
    })

    it('orders NetCDF first and selects it by default when OPeNDAP is not available', async () => {
        stubCollectionFetch({
            collectionEntryId: 'FMT_2',
            caps: {
                conceptId: 'C-FMT-2',
                shortName: 'FMT',
                capabilitiesVersion: '3',
                summary: {
                    subsetting: {
                        bbox: true,
                        dimension: false,
                        shape: false,
                        temporal: true,
                        variable: true,
                    },
                    reprojection: {
                        supported: false,
                        supportedProjections: [],
                        interpolationMethods: [],
                    },
                    averaging: { time: false, area: false },
                    concatenation: false,
                    outputFormats: [
                        'text/csv',
                        'image/tiff',
                        'application/x-netcdf4',
                    ],
                },
                services: [
                    {
                        name: 'harmony-service',
                        href: 'https://harmony.earthdata.nasa.gov/service',
                        capabilities: {
                            subsetting: {
                                bbox: true,
                                variable: true,
                                multipleVariables: true,
                            },
                            outputFormats: [
                                'text/csv',
                                'image/tiff',
                                'application/x-netcdf4',
                            ],
                        },
                    },
                ],
                variables: [],
                configuredOutputFormats: [],
            },
            collectionUmm: baseCollectionUmm,
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )
        el.dataAccessMode = 'subset'
        el.collectionEntryId = 'FMT_2'

        await waitUntil(
            () => Boolean(el.collectionWithServices),
            'expected collectionWithServices to be populated',
            { timeout: 3000 }
        )

        const formatKeys = el.collectionWithServices.configuredOutputFormats.map(
            (f: any) => f.key
        )

        expect(formatKeys).to.deep.equal([
            'application/netcdf',
            'text/csv',
            'image/tiff',
        ])

        expect(el.selectedFormat.key).to.equal('application/netcdf')
    })
})

describe('<terra-data-subsetter> web links pagination and scroll behavior', () => {
    let getJobPageStub: sinon.SinonStub

    afterEach(() => {
        sinon.restore()
        sharedQueryClient.clear()
    })

    const baseCaps = {
        conceptId: 'C123-TEST',
        shortName: 'PAG_COL',
        summary: {
            subsetting: {
                bbox: true,
                dimension: false,
                shape: false,
                temporal: false,
                variable: false,
            },
            outputFormats: ['application/x-netcdf4'],
        },
        services: [
            {
                name: 'harmony',
                capabilities: {
                    subsetting: {
                        bbox: true,
                    },
                    outputFormats: ['application/x-netcdf4'],
                },
            },
        ],
        variables: [],
        configuredOutputFormats: [],
    }

    const baseCollectionUmm = {
        EntryTitle: 'Pagination Test Collection',
        ShortName: 'PAG_COL',
        Version: '1',
        TemporalExtents: [],
        SpatialExtent: {},
    }

    function createJobStatus(options: {
        jobID: string
        status?: string
        linkCount: number
        numInputGranules?: number
        hasNextLink?: boolean
    }) {
        const links: any[] = Array.from({ length: options.linkCount }, (_, i) => ({
            href: `https://example.com/file_${options.jobID}_${i + 1}.nc`,
            rel: 'data',
            title: `file_${options.jobID}_${i + 1}.nc`,
        }))

        if (options.hasNextLink) {
            links.push({
                href: `https://harmony.earthdata.nasa.gov/jobs/${options.jobID}?page=2`,
                rel: 'next',
            })
        }

        return {
            jobID: options.jobID,
            status: options.status ?? 'running',
            message: 'The job is running.',
            progress: 50,
            numInputGranules: options.numInputGranules ?? 200,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            links,
        }
    }

    async function mountSubsetterWithJob(jobId: string, jobStatus: any) {
        stubCollectionFetch({
            collectionEntryId: 'PAG_1',
            caps: baseCaps,
            collectionUmm: baseCollectionUmm,
            jobStatuses: { [jobId]: jobStatus },
        })

        const originalStartJob = HarmonyRequestController.prototype.startJob
        HarmonyRequestController.prototype.startJob = (async () => {
            return { jobID: jobId } as any
        }) as typeof HarmonyRequestController.prototype.startJob

        try {
            const el: any = await fixture(
                html`<terra-data-subsetter></terra-data-subsetter>`
            )
            el.dataAccessMode = 'subset'
            el.collectionEntryId = 'PAG_1'

            await waitUntil(
                () => Boolean(el.collectionWithServices),
                'expected collectionWithServices to populate',
                { timeout: 3000 }
            )
            await elementUpdated(el)

            const getDataButton = Array.from(
                el.shadowRoot?.querySelectorAll('button') ?? []
            ).find(button => button.textContent?.trim() === 'Get Data') as
                | HTMLButtonElement
                | undefined

            getDataButton?.click()

            await waitUntil(
                () => (el.shadowRoot?.querySelectorAll('.file-item').length ?? 0) > 0,
                'expected web links to render',
                { timeout: 3000 }
            )
            await elementUpdated(el)

            return el
        } finally {
            HarmonyRequestController.prototype.startJob = originalStartJob
        }
    }

    it('slices initial web links display to 100 items and increments on scroll', async () => {
        const jobStatus = createJobStatus({
            jobID: 'job-slice-test',
            linkCount: 150,
            numInputGranules: 200,
        })
        const el = await mountSubsetterWithJob('job-slice-test', jobStatus)

        const fileItemsBefore = el.shadowRoot?.querySelectorAll('.file-item')
        expect(fileItemsBefore?.length).to.equal(100)

        const summary = el.shadowRoot?.querySelector('#web-links-summary')
        expect(summary?.textContent).to.include('Showing 100 of estimated 200 files.')

        const fileList = el.shadowRoot?.querySelector(
            '#web-links-list'
        ) as HTMLElement
        Object.defineProperty(fileList, 'scrollHeight', {
            value: 1000,
            configurable: true,
        })
        Object.defineProperty(fileList, 'scrollTop', {
            value: 800,
            configurable: true,
        })
        Object.defineProperty(fileList, 'clientHeight', {
            value: 200,
            configurable: true,
        })

        fileList.dispatchEvent(new Event('scroll'))
        await elementUpdated(el)

        const fileItemsAfter = el.shadowRoot?.querySelectorAll('.file-item')
        expect(fileItemsAfter?.length).to.equal(150)
        expect(summary?.textContent).to.include(
            'Showing all 150 currently loaded files of estimated 200.'
        )
    })

    it('dynamically fetches next page from Harmony when user scrolls to end of loaded links', async () => {
        getJobPageStub = sinon.stub(harmonyApi, 'getJobPage').resolves({
            jobID: 'job-fetch-test',
            status: 'running',
            progress: 60,
            links: [
                {
                    href: 'https://example.com/file_page2_1.nc',
                    rel: 'data',
                    title: 'file_page2_1.nc',
                },
                {
                    href: 'https://example.com/file_page2_2.nc',
                    rel: 'data',
                    title: 'file_page2_2.nc',
                },
            ],
        } as any)

        const jobStatus = createJobStatus({
            jobID: 'job-fetch-test',
            linkCount: 100,
            numInputGranules: 200,
            hasNextLink: true,
        })
        const el = await mountSubsetterWithJob('job-fetch-test', jobStatus)

        const fileList = el.shadowRoot?.querySelector(
            '#web-links-list'
        ) as HTMLElement
        Object.defineProperty(fileList, 'scrollHeight', {
            value: 1000,
            configurable: true,
        })
        Object.defineProperty(fileList, 'scrollTop', {
            value: 800,
            configurable: true,
        })
        Object.defineProperty(fileList, 'clientHeight', {
            value: 200,
            configurable: true,
        })

        fileList.dispatchEvent(new Event('scroll'))

        await waitUntil(
            () => getJobPageStub.calledOnce,
            'expected harmonyApi.getJobPage to be called'
        )
        await elementUpdated(el)

        expect(getJobPageStub.firstCall.args[0]).to.equal(
            'https://harmony.earthdata.nasa.gov/jobs/job-fetch-test?page=2'
        )

        const fileItems = el.shadowRoot?.querySelectorAll('.file-item')
        expect(fileItems?.length).to.equal(102)
    })

    it('exhausts pagination and prevents repeated fetch calls when subsequent page has no next link', async () => {
        getJobPageStub = sinon.stub(harmonyApi, 'getJobPage').resolves({
            jobID: 'job-exhaust-test',
            status: 'running',
            progress: 70,
            links: [
                {
                    href: 'https://example.com/file_exhaust_1.nc',
                    rel: 'data',
                    title: 'file_exhaust_1.nc',
                },
            ],
        } as any)

        const jobStatus = createJobStatus({
            jobID: 'job-exhaust-test',
            linkCount: 100,
            numInputGranules: 200,
            hasNextLink: true,
        })
        const el = await mountSubsetterWithJob('job-exhaust-test', jobStatus)

        const fileList = el.shadowRoot?.querySelector(
            '#web-links-list'
        ) as HTMLElement
        Object.defineProperty(fileList, 'scrollHeight', {
            value: 1000,
            configurable: true,
        })
        Object.defineProperty(fileList, 'scrollTop', {
            value: 800,
            configurable: true,
        })
        Object.defineProperty(fileList, 'clientHeight', {
            value: 200,
            configurable: true,
        })

        // First scroll: triggers fetch
        fileList.dispatchEvent(new Event('scroll'))

        await waitUntil(() => getJobPageStub.calledOnce)
        await elementUpdated(el)

        // Second scroll: pagination is exhausted, should not call getJobPage again
        fileList.dispatchEvent(new Event('scroll'))
        await elementUpdated(el)

        expect(getJobPageStub.callCount).to.equal(1)
    })

    it('aborts in-flight pagination request and discards results when switching jobs', async () => {
        let abortSignalObserved: AbortSignal | undefined
        let resolveJobPage: (value: any) => void

        const pagePromise = new Promise(resolve => {
            resolveJobPage = resolve
        })

        getJobPageStub = sinon
            .stub(harmonyApi, 'getJobPage')
            .callsFake((_url, options) => {
                abortSignalObserved = options?.signal
                return pagePromise as any
            })

        const jobStatusA = createJobStatus({
            jobID: 'job-A',
            linkCount: 100,
            numInputGranules: 200,
            hasNextLink: true,
        })

        const el = await mountSubsetterWithJob('job-A', jobStatusA)

        const fileList = el.shadowRoot?.querySelector(
            '#web-links-list'
        ) as HTMLElement
        Object.defineProperty(fileList, 'scrollHeight', {
            value: 1000,
            configurable: true,
        })
        Object.defineProperty(fileList, 'scrollTop', {
            value: 800,
            configurable: true,
        })
        Object.defineProperty(fileList, 'clientHeight', {
            value: 200,
            configurable: true,
        })

        // Trigger in-flight scroll on Job A
        fileList.dispatchEvent(new Event('scroll'))

        await waitUntil(() => Boolean(abortSignalObserved))
        expect(abortSignalObserved?.aborted).to.be.false

        // Switch to Job B while Job A fetch is in flight
        el.jobId = 'job-B'
        await elementUpdated(el)

        // Verify the abort signal was triggered
        expect(abortSignalObserved?.aborted).to.be.true

        // Now resolve the in-flight promise for Job A with stale data
        resolveJobPage!({
            jobID: 'job-A',
            links: [
                {
                    href: 'https://example.com/stale-job-A-link.nc',
                    rel: 'data',
                    title: 'stale-job-A-link.nc',
                },
            ],
        })
        await elementUpdated(el)

        // Verify that Job A's stale links were NOT appended
        const jobALink = el.shadowRoot?.querySelector('a[href*="stale-job-A-link"]')
        expect(jobALink).to.not.exist
    })
})

describe('<terra-data-subsetter> collection search without a pre-selected collection', () => {
    afterEach(() => {
        sinon.restore()
    })

    const baseCaps = {
        summary: {
            subsetting: {
                bbox: false,
                dimension: false,
                shape: false,
                temporal: false,
                variable: false,
            },
            reprojection: {
                supported: false,
                supportedProjections: [],
                interpolationMethods: [],
            },
            averaging: { time: false, area: false },
            concatenation: false,
            outputFormats: [],
        },
        capabilitiesVersion: '1',
        configuredOutputFormats: [],
        services: [],
        variables: [],
    }

    const baseCollectionUmm = {
        ShortName: 'S1',
        Version: '1',
        EntryTitle: 'Test',
        SpatialExtent: {
            GranuleSpatialRepresentation: 'N/A',
            HorizontalSpatialDomain: {
                Geometry: {
                    CoordinateSystem: 'EPSG:4326',
                    BoundingRectangles: {
                        WestBoundingCoordinate: 0,
                        NorthBoundingCoordinate: 0,
                        EastBoundingCoordinate: 0,
                        SouthBoundingCoordinate: 0,
                    },
                },
            },
        },
        TemporalExtents: [],
    }

    it('shows the collection search UI when no collection-entry-id, short-name, or version is provided', async () => {
        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        await elementUpdated(el)

        expect(el.shadowRoot?.textContent).to.include('Search for Collection')

        const searchInput = el.shadowRoot?.querySelector('#search-input')
        expect(searchInput).to.exist
    })

    it('triggers a collection search when the user types into the collection search terra-input', async () => {
        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        await elementUpdated(el)

        const searchInput = el.shadowRoot?.querySelector('#search-input') as any
        await searchInput.updateComplete

        const innerInput = searchInput.shadowRoot?.querySelector('.input__control')
        innerInput.value = 'rainfall'
        innerInput.dispatchEvent(
            new Event('input', { bubbles: true, composed: true })
        )

        await waitUntil(
            () => el.collectionSearchQuery === 'rainfall',
            'expected collectionSearchQuery to be updated after the debounced search handler runs',
            { timeout: 2000 }
        )
    })

    it('fetches the most-used EOSDIS collections by default (no search term yet)', async () => {
        sinon.stub(globalThis, 'fetch').callsFake((input: any) => {
            const url =
                typeof input === 'string' ? input : (input?.url ?? String(input))

            if (url.includes('collections.umm_json')) {
                expect(url).to.include('consortium=EOSDIS')
                expect(url).to.include('has_granules_or_opensearch=true')
                expect(url).to.include('sort_key')
                expect(url).to.include('usage_score')
                expect(url).to.not.include('keyword=')

                return okJson({
                    hits: 1,
                    items: [
                        {
                            meta: {
                                'concept-id': 'C1-TEST',
                                'native-id': 'DEFAULT_COL_1',
                                'provider-id': 'TEST_PROVIDER',
                            },
                            umm: {
                                EntryTitle: 'Default Most-Used Collection',
                                Abstract: 'A commonly used collection',
                            },
                        },
                    ],
                })
            }

            return okJson({})
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        await waitUntil(
            () =>
                Boolean(
                    el.shadowRoot?.textContent?.includes(
                        'Default Most-Used Collection'
                    )
                ),
            'expected the default (by-usage) collection search results to populate',
            { timeout: 3000 }
        )
    })

    it("populates each result's date range and spatial area from TemporalExtents/SpatialExtent, and omits provider/type", async () => {
        sinon.stub(globalThis, 'fetch').callsFake((input: any) => {
            const url =
                typeof input === 'string' ? input : (input?.url ?? String(input))

            if (url.includes('collections.umm_json')) {
                return okJson({
                    hits: 2,
                    items: [
                        {
                            meta: {
                                'concept-id': 'C1-TEST',
                                'native-id': 'GLOBAL_COL_1',
                                'provider-id': 'TEST_PROVIDER_1',
                            },
                            umm: {
                                EntryTitle: 'Global Coverage Collection',
                                Abstract: 'Covers the whole globe',
                                TemporalExtents: [
                                    {
                                        RangeDateTimes: [
                                            {
                                                BeginningDateTime:
                                                    '2015-06-01T00:00:00Z',
                                            },
                                        ],
                                        EndsAtPresentFlag: true,
                                    },
                                ],
                                SpatialExtent: {
                                    HorizontalSpatialDomain: {
                                        Geometry: {
                                            BoundingRectangles: [
                                                {
                                                    WestBoundingCoordinate: -180,
                                                    EastBoundingCoordinate: 180,
                                                    NorthBoundingCoordinate: 90,
                                                    SouthBoundingCoordinate: -90,
                                                },
                                            ],
                                        },
                                    },
                                },
                            },
                        },
                        {
                            meta: {
                                'concept-id': 'C2-TEST',
                                'native-id': 'REGIONAL_COL_1',
                                'provider-id': 'TEST_PROVIDER_2',
                            },
                            umm: {
                                EntryTitle: 'Regional Coverage Collection',
                                Abstract: 'Covers a region',
                                TemporalExtents: [
                                    {
                                        RangeDateTimes: [
                                            {
                                                BeginningDateTime:
                                                    '2010-01-01T00:00:00Z',
                                                EndingDateTime:
                                                    '2012-12-31T00:00:00Z',
                                            },
                                        ],
                                    },
                                ],
                                SpatialExtent: {
                                    HorizontalSpatialDomain: {
                                        Geometry: {
                                            BoundingRectangles: [
                                                {
                                                    WestBoundingCoordinate: -20,
                                                    EastBoundingCoordinate: 20,
                                                    NorthBoundingCoordinate: 10,
                                                    SouthBoundingCoordinate: -10,
                                                },
                                            ],
                                        },
                                    },
                                },
                            },
                        },
                    ],
                })
            }

            return okJson({})
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        await waitUntil(
            () =>
                Boolean(
                    el.shadowRoot?.textContent?.includes('Global Coverage Collection')
                ),
            'expected search results to populate',
            { timeout: 3000 }
        )

        const text = el.shadowRoot?.textContent ?? ''

        // date range + spatial area are populated from the real metadata
        expect(text).to.include('2015-06-01 - ongoing')
        expect(text).to.include('Global')
        expect(text).to.include('2010-01-01 - 2012-12-31')
        expect(text).to.include('lat')
        expect(text).to.include('lon')

        // provider and the (worthless) type tag are no longer shown
        expect(text).to.not.include('TEST_PROVIDER_1')
        expect(text).to.not.include('TEST_PROVIDER_2')
        expect(el.shadowRoot?.querySelector('.tag-mini')).to.not.exist
    })

    it('searches CMR by keyword (relevance) once the user enters a search term', async () => {
        let sawKeywordRequest = false

        sinon.stub(globalThis, 'fetch').callsFake((input: any) => {
            const url =
                typeof input === 'string' ? input : (input?.url ?? String(input))

            if (url.includes('collections.umm_json')) {
                if (url.includes('keyword=')) {
                    sawKeywordRequest = true
                    // keyword is wrapped in wildcards (`*rainfall*`) by
                    // #toCollectionsSearchParams for substring matching
                    expect(url).to.include('keyword=*rainfall*')
                    // keyword searches rely on CMR's default relevance sort —
                    // usage_score sorting is only for the no-keyword default view
                    expect(url).to.not.include('sort_key')

                    return okJson({
                        hits: 1,
                        items: [
                            {
                                meta: {
                                    'concept-id': 'C2-TEST',
                                    'native-id': 'RAINFALL_COL_1',
                                    'provider-id': 'TEST_PROVIDER',
                                },
                                umm: {
                                    EntryTitle: 'Rainfall Measurement Collection',
                                    Abstract: 'Rainfall data',
                                },
                            },
                        ],
                    })
                }

                // initial default (by-usage) request before the user types anything
                return okJson({ hits: 0, items: [] })
            }

            return okJson({})
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        el.handleCollectionSearch('rainfall')

        await waitUntil(
            () => sawKeywordRequest,
            'expected a keyword-based CMR search request to be sent',
            { timeout: 3000 }
        )
        await waitUntil(
            () =>
                Boolean(
                    el.shadowRoot?.textContent?.includes(
                        'Rainfall Measurement Collection'
                    )
                ),
            'expected the keyword search results to populate',
            { timeout: 3000 }
        )
    })

    it('hides the collection search once a collection has been resolved', async () => {
        stubCollectionFetch({
            collectionEntryId: 'S1_1',
            caps: { conceptId: 'C1-TEST', ...baseCaps },
            collectionUmm: baseCollectionUmm,
        })

        const el: any = await fixture(
            html`<terra-data-subsetter
                collection-entry-id="S1_1"
            ></terra-data-subsetter>`
        )

        await waitUntil(
            () => Boolean(el.collectionWithServices),
            'expected collectionWithServices to be populated by CollectionController',
            { timeout: 3000 }
        )
        await elementUpdated(el)

        expect(el.shadowRoot?.querySelector('#search-input')).to.not.exist
    })

    it('hides the results list after a collection is selected, and shows it again when the search input is refocused', async () => {
        sinon.stub(globalThis, 'fetch').callsFake((input: any) => {
            const url =
                typeof input === 'string' ? input : (input?.url ?? String(input))

            if (url.includes('collections.umm_json')) {
                return okJson({
                    hits: 1,
                    items: [
                        {
                            meta: {
                                'concept-id': 'C1-TEST',
                                'native-id': 'DEFAULT_COL_1',
                                'provider-id': 'TEST_PROVIDER',
                            },
                            umm: {
                                EntryTitle: 'Default Most-Used Collection',
                                Abstract: 'A commonly used collection',
                            },
                        },
                    ],
                })
            }

            // collection capabilities/umm lookups triggered once a collection is selected
            return okJson({})
        })

        const el: any = await fixture(
            html`<terra-data-subsetter></terra-data-subsetter>`
        )

        await waitUntil(
            () =>
                Boolean(
                    el.shadowRoot?.textContent?.includes(
                        'Default Most-Used Collection'
                    )
                ),
            'expected the default collection search results to populate',
            { timeout: 3000 }
        )

        expect(el.collectionSearchResultsVisible).to.be.true

        el.shadowRoot?.querySelector<HTMLElement>('.result-item-mini')?.click()

        await elementUpdated(el)

        expect(el.collectionSearchResultsVisible).to.be.false
        expect(el.shadowRoot?.querySelector('.result-item-mini')).to.not.exist

        const searchInput = el.shadowRoot?.querySelector('#search-input') as any
        searchInput.dispatchEvent(new CustomEvent('terra-focus'))

        await elementUpdated(el)

        expect(el.collectionSearchResultsVisible).to.be.true

        await waitUntil(
            () => Boolean(el.shadowRoot?.querySelector('.result-item-mini')),
            'expected the results list to reappear once the search input regains focus',
            { timeout: 3000 }
        )
    })
})
