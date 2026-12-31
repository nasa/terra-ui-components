import { expect } from '@open-wc/testing'
import { QueryClient } from '@tanstack/query-core'
import type { ReactiveController, ReactiveControllerHost } from 'lit'
import sinon from 'sinon'
import { Status, type SubsetJobStatus } from '../../../apis/harmony.api.js'
import { CollectionController } from '../../../controllers/collection.controller.js'
import { HarmonyRequestController } from '../../../controllers/harmony-request.controller.js'
import { deleteDataByKey, IndexedDbStores } from '../../../internal/indexeddb.js'
import type { QueryClientHost } from '../../../mixins/query-client.mixin.js'
import type { Variable } from '../../browse-variables/browse-variables.types.js'
import type TerraTimeSeries from '../time-series.component.js'
import { TimeSeriesController } from '../time-series.controller.js'
import { TimeSeriesReconciliationStatus } from '../time-series.types.js'
import TimeSeriesCacheService from '../time-series-cache.service.js'

const HARMONY_GAS_CSV = [
    'User Start Date:,2009-01-01T00:00:00Z',
    'User End Date:,2009-01-05T23:59:59Z',
    'User Bounding Box:,62, 5, 95, 40',
    'Fill Value:,-9999.9',
    '',
    'time,mean_GPM_3IMERGHH_07_precipitation',
    '2009-01-01T00:30:00.000Z,0.25',
    '2009-01-05T12:00:00.000Z,0.50',
].join('\r\n')

function makePointCsv(options: {
    unit: string
    rows: Array<[string, string]>
}): string {
    return [
        'prod_name,GPM_3IMERGHH.07',
        'param_short_name,precipitation',
        `unit,${options.unit}`,
        'undef,-9999.9',
        'mean,1.0000e-01',
        'Request_time,2026-04-01 12:00:00',
        '',
        'Timestamp (UTC),Data',
        ...options.rows.map(([ts, val]) => `${ts},${val}`),
    ].join('\n')
}

function makeVariable(overrides: Partial<Variable> = {}): Variable {
    return {
        dataFieldId: 'GPM_3IMERGHH_07_precipitation',
        dataProductShortName: 'GPM_3IMERGHH',
        dataProductVersion: '07',
        dataFieldShortName: 'precipitation',
        dataFieldAccessName: 'precipitation',
        dataFieldLongName: 'Precipitation',
        dataProductLongName: 'GPM IMERG',
        dataProductTimeInterval: 'daily',
        dataProductWest: -180,
        dataProductSouth: -90,
        dataProductEast: 180,
        dataProductNorth: 90,
        dataProductSpatialResolution: '0.1deg',
        dataProductBeginDateTime: '2000-01-01T00:00:00Z',
        dataProductEndDateTime: '2030-01-01T00:00:00Z',
        dataFieldKeywords: [],
        dataFieldUnits: 'mm/hr',
        dataProductDescriptionUrl: '',
        dataFieldDescriptionUrl: '',
        dataProductInstrumentShortName: 'GPM',
        ...overrides,
    }
}

type TestHost = ReactiveControllerHost &
    TerraTimeSeries &
    QueryClientHost & {
        emittedEvents: Array<{ name: string; detail: unknown }>
    }

function makeHost(overrides: Partial<TerraTimeSeries> = {}): TestHost {
    const controllers: ReactiveController[] = []
    const emittedEvents: Array<{ name: string; detail: unknown }> = []

    return {
        addController: (controller: ReactiveController) =>
            controllers.push(controller),
        removeController: () => {},
        requestUpdate: () => {},
        get updateComplete() {
            return Promise.resolve(true)
        },
        queryClient: new QueryClient({
            defaultOptions: { queries: { retry: false } },
        }),
        dispatchEvent: () => true,
        emit: (name: string, options?: CustomEventInit) => {
            emittedEvents.push({ name, detail: options?.detail })
            return new CustomEvent(name, options)
        },
        emittedEvents,
        catalogVariable: makeVariable(),
        catalogVariables: [],
        startDate: '2009-01-01T00:00:00Z',
        endDate: '2009-01-05T23:59:59Z',
        location: '62,5,95,40',
        cache: false,
        bearerToken: 'test-token',
        environment: 'prod',
        ...overrides,
    } as unknown as TestHost
}

function stubHarmonyAndFetch(csvResponses: string[]) {
    sinon
        .stub(CollectionController.prototype, 'conceptId')
        .get(() => 'C2723754847-GES_DISC')

    let jobIndex = 0
    const jobsById = new Map<string, SubsetJobStatus>()
    let activeJob: SubsetJobStatus | undefined

    sinon.stub(HarmonyRequestController.prototype, 'startJob').callsFake(async () => {
        jobIndex += 1
        const job: SubsetJobStatus = {
            jobID: `job-${jobIndex}`,
            status: Status.SUCCESSFUL,
            message: '',
            progress: 100,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            dataExpiration: '2026-04-01T00:00:00.000Z',
            request: 'https://harmony.earthdata.nasa.gov/test',
            numInputGranules: 1,
            links: [
                {
                    rel: 'data',
                    href: `https://example.org/proxy-timeseries/${jobIndex}.csv`,
                    title: 'CSV',
                    type: 'text/csv',
                },
            ],
        }
        jobsById.set(job.jobID, job)
        return job
    })

    sinon
        .stub(HarmonyRequestController.prototype, 'startPollForJobStatus')
        .callsFake((jobId: string) => {
            activeJob = jobsById.get(jobId)
        })
    sinon.stub(HarmonyRequestController.prototype, 'data').get(() => activeJob)

    let fetchIndex = 0
    return sinon.stub(globalThis, 'fetch').callsFake(async () => {
        const body = csvResponses[Math.min(fetchIndex, csvResponses.length - 1)]
        fetchIndex += 1
        return new Response(body, { status: 200 })
    })
}

describe('TimeSeriesController', () => {
    afterEach(() => {
        sinon.restore()
    })

    describe('CSV header parsing and chunk merging', () => {
        it('preserves full GAS headers and unquoted multi-comma bounding boxes via parseTimeSeriesCsv', async () => {
            stubHarmonyAndFetch([HARMONY_GAS_CSV])
            const host = makeHost()
            const controller = new TimeSeriesController(host)

            await controller.task.run()

            const dataEvent = host.emittedEvents.find(
                e => e.name === 'terra-time-series-data-change'
            )
            expect(dataEvent).to.exist
            const detail = dataEvent!.detail as {
                data: {
                    header?: {
                        entries: Array<{ key: string; rawValue: string }>
                        dataHeaders: string[]
                    }
                    metadata: Record<string, string | number>
                }
            }

            expect(detail.data.header).to.exist
            expect(detail.data.header?.dataHeaders).to.deep.equal([
                'time',
                'mean_GPM_3IMERGHH_07_precipitation',
            ])
            expect(detail.data.metadata['User Bounding Box:']).to.equal(
                '62, 5, 95, 40'
            )
            expect(detail.data.header?.entries).to.deep.include({
                key: 'User Bounding Box:',
                rawValue: '62, 5, 95, 40',
            })
        })

        it('treats timezone-less Cloud Giovanni and Harmony GAS timestamps as UTC without local-offset shift', async () => {
            const pointCsv = makePointCsv({
                unit: 'mm/hr',
                rows: [
                    ['2019-01-01 06:00', '0.07'],
                    ['2019-01-01T06:30:00', '0.02'],
                    ['2019-01-01T07:00:00.000000000', '0.15'],
                    ['2019-01-01T09:30:00+02:00', '0.25'],
                ],
            })
            stubHarmonyAndFetch([pointCsv])
            const host = makeHost({
                startDate: '2019-01-01T06:00:00Z',
                endDate: '2019-01-01T08:00:00Z',
                location: '33.9375,-86.9375',
            })
            const controller = new TimeSeriesController(host)

            await controller.task.run()

            expect(controller.lastSeriesResults).to.have.length(1)
            expect(
                controller.lastSeriesResults?.[0].data.map(row => row.timestamp)
            ).to.deep.equal([
                '2019-01-01T06:00:00.000Z',
                '2019-01-01T06:30:00.000Z',
                '2019-01-01T07:00:00.000Z',
                '2019-01-01T07:30:00.000Z',
            ])
        })

        it('merges headers across stitched chunks and omits conflicting invariant fields', async () => {
            const warnStub = sinon.stub(console, 'warn')
            const chunk1 = makePointCsv({
                unit: 'mm/hr',
                rows: [
                    ['2019-01-01T00:00:00Z', '0.10'],
                    ['2019-01-05T00:00:00Z', '0.20'],
                ],
            })
            const chunk2 = makePointCsv({
                unit: 'm/s',
                rows: [
                    ['2019-01-06T00:00:00Z', '0.30'],
                    ['2019-01-10T00:00:00Z', '0.40'],
                ],
            })
            const fetchStub = stubHarmonyAndFetch([chunk1, chunk2])
            const host = makeHost({
                startDate: '2019-01-01T00:00:00Z',
                endDate: '2019-01-10T23:59:59Z',
                location: '33.9375,-86.9375',
            })
            const controller = new TimeSeriesController(host)

            await controller.task.run()

            expect(fetchStub.callCount).to.equal(2)
            expect(warnStub.calledOnce).to.be.true
            const dataEvent = host.emittedEvents.find(
                e => e.name === 'terra-time-series-data-change'
            )
            const detail = dataEvent!.detail as {
                data: {
                    header?: {
                        entries: Array<{ key: string; rawValue: string }>
                        omittedKeys?: string[]
                        omittedConflicts?: Array<{ key: string; values: string[] }>
                    }
                    metadata: Record<string, string | number>
                }
            }

            expect(detail.data.header?.omittedKeys).to.deep.equal(['unit'])
            expect(detail.data.header?.omittedConflicts).to.deep.equal([
                { key: 'unit', values: ['mm/hr', 'm/s'] },
            ])
            expect(detail.data.header?.entries.some(e => e.key === 'unit')).to.be
                .false
            expect(detail.data.metadata.unit).to.be.undefined
            expect(controller.lastSeriesResults).to.have.length(1)
            expect(controller.lastSeriesResults?.[0].reconciliationStatus).to.equal(
                TimeSeriesReconciliationStatus.StitchedChunks
            )
        })
    })

    describe('reconciliationStatus and lastSeriesResults', () => {
        const cacheService = new TimeSeriesCacheService()
        const cacheKeysToClean: string[] = []

        afterEach(async () => {
            while (cacheKeysToClean.length > 0) {
                const key = cacheKeysToClean.pop()!
                await deleteDataByKey(IndexedDbStores.TIME_SERIES, key)
            }
        })

        it('populates lastSeriesResults for all variables in a multi-variable plot with filtered rows and single_request status', async () => {
            const varA = makeVariable({
                dataFieldId: 'VAR_A_precip',
                dataFieldShortName: 'precip',
            })
            const varB = makeVariable({
                dataFieldId: 'VAR_B_temp',
                dataFieldShortName: 'temp',
            })
            const csvA = makePointCsv({
                unit: 'mm/hr',
                rows: [
                    ['2019-01-01T00:00:00Z', '0.10'],
                    ['2019-01-02T00:00:00Z', '-9999.9'],
                    ['2019-01-03T00:00:00Z', '0.30'],
                ],
            })
            const csvB = makePointCsv({
                unit: 'K',
                rows: [
                    ['2019-01-01T00:00:00Z', '280.5'],
                    ['2019-01-03T00:00:00Z', '281.5'],
                ],
            })
            stubHarmonyAndFetch([csvA, csvB])

            const host = makeHost({
                catalogVariable: varA,
                catalogVariables: [varA, varB],
                startDate: '2019-01-01T00:00:00Z',
                endDate: '2019-01-03T23:59:59Z',
                location: '33.9375,-86.9375',
            })
            const controller = new TimeSeriesController(host)

            await controller.task.run()

            expect(controller.lastSeriesResults).to.have.length(2)
            expect(controller.lastSeriesResults?.[0].variable.dataFieldId).to.equal(
                'VAR_A_precip'
            )
            expect(controller.lastSeriesResults?.[0].reconciliationStatus).to.equal(
                TimeSeriesReconciliationStatus.SingleRequest
            )
            // Fill value (-9999.9) filtered out from export rows
            expect(
                controller.lastSeriesResults?.[0].data.map(r => r.value)
            ).to.deep.equal(['0.10', '0.30'])

            expect(controller.lastSeriesResults?.[1].variable.dataFieldId).to.equal(
                'VAR_B_temp'
            )
            expect(controller.lastSeriesResults?.[1].reconciliationStatus).to.equal(
                TimeSeriesReconciliationStatus.SingleRequest
            )
            expect(
                controller.lastSeriesResults?.[1].data.map(r => r.value)
            ).to.deep.equal(['280.5', '281.5'])

            // Clearing inputs after changing variables clears lastSeriesResults too
            host.catalogVariables = [makeVariable({ dataFieldId: 'VAR_C_other' })]
            host.location = undefined
            await controller.task.run()
            expect(controller.lastSeriesResults).to.be.undefined
        })

        it('marks cached hits as cached_exact when unclipped and cached_slice when trimmed to a narrower window', async () => {
            const variable = makeVariable({ dataFieldId: 'CACHE_STATUS_VAR' })
            const location = '33.9375,-86.9375'
            const cacheKey = cacheService.getCacheKeyForVariable(
                variable.dataFieldId,
                location,
                'prod'
            )
            cacheKeysToClean.push(cacheKey)

            const pointCsv = makePointCsv({
                unit: 'mm/hr',
                rows: [
                    ['2019-01-01T00:00:00Z', '0.10'],
                    ['2019-01-03T00:00:00Z', '0.20'],
                    ['2019-01-05T00:00:00Z', '0.30'],
                ],
            })
            const fetchStub = stubHarmonyAndFetch([pointCsv])

            const host = makeHost({
                catalogVariable: variable,
                startDate: '2019-01-01T00:00:00Z',
                endDate: '2019-01-05T23:59:59Z',
                location,
                cache: true,
            })
            const controller = new TimeSeriesController(host)

            // 1. Initial fetch populates cache
            await controller.task.run()
            expect(fetchStub.callCount).to.equal(1)
            expect(controller.lastSeriesResults?.[0].reconciliationStatus).to.equal(
                TimeSeriesReconciliationStatus.SingleRequest
            )

            // 2. Exact same range served from cache without trimming -> cached_exact
            await controller.task.run()
            expect(fetchStub.callCount).to.equal(1)
            expect(controller.lastSeriesResults?.[0].reconciliationStatus).to.equal(
                TimeSeriesReconciliationStatus.CachedExact
            )

            // 3. Narrower window served from cache -> cached_slice
            host.startDate = '2019-01-02T00:00:00Z'
            host.endDate = '2019-01-04T23:59:59Z'
            await controller.task.run()
            expect(fetchStub.callCount).to.equal(1)
            expect(controller.lastSeriesResults?.[0].reconciliationStatus).to.equal(
                TimeSeriesReconciliationStatus.CachedSlice
            )
            expect(
                controller.lastSeriesResults?.[0].data.map(r => r.value)
            ).to.deep.equal(['0.20'])
        })
    })
})
