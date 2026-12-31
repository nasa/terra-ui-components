import { expect } from '@open-wc/testing'
import { deleteDataByKey, IndexedDbStores } from '../../../internal/indexeddb.js'
import {
    type TimeSeriesCsvHeader,
    TimeSeriesReconciliationStatus,
    type VariableDbEntry,
} from '../time-series.types.js'
import TimeSeriesCacheService from '../time-series-cache.service.js'

const toEntry = (overrides: Record<string, unknown>): VariableDbEntry =>
    ({
        variableEntryId: 'var_1',
        key: 'var_1_1.00,%202.00_prod',
        startDate: '2024-01-01T00:00:00.000Z',
        endDate: '2024-01-10T00:00:00.000Z',
        cachedAt: Date.now(),
        metadata: {
            prod_name: 'Product',
            param_short_name: 'param',
            param_name: 'Parameter',
            unit: 'unit',
            begin_time: '2024-01-01T00:00:00.000Z',
            end_time: '2024-01-10T00:00:00.000Z',
            lat: 0,
            lon: 0,
        },
        data: [],
        ...overrides,
    }) as VariableDbEntry

describe('TimeSeriesCacheService', () => {
    let service: TimeSeriesCacheService

    beforeEach(() => {
        service = new TimeSeriesCacheService()
    })

    it('creates environment-aware cache key with normalized coordinates', () => {
        const key = service.getCacheKeyForVariable(
            'GPM_3IMERGHH_07_precipitation',
            '33.9375,-86.9375',
            'prod'
        )

        expect(key).to.equal('GPM_3IMERGHH_07_precipitation_33.94,%20-86.94_prod')
    })

    it('returns full gap when no cached entry exists', () => {
        const start = new Date('2024-01-01T00:00:00.000Z')
        const end = new Date('2024-01-10T00:00:00.000Z')

        const gaps = service.calculateDataGaps(start, end)

        expect(gaps).to.have.length(1)
        expect(gaps[0].start.toISOString()).to.equal(start.toISOString())
        expect(gaps[0].end.toISOString()).to.equal(end.toISOString())
    })

    it('returns leading and trailing gaps around cached range', () => {
        const start = new Date('2024-01-01T00:00:00.000Z')
        const end = new Date('2024-01-12T00:00:00.000Z')

        const existing = toEntry({
            startDate: '2024-01-03T00:00:00.000Z',
            endDate: '2024-01-10T00:00:00.000Z',
        })

        const gaps = service.calculateDataGaps(start, end, existing)

        expect(gaps).to.have.length(2)
        expect(gaps[0].start.toISOString()).to.equal('2024-01-01T00:00:00.000Z')
        expect(gaps[0].end.toISOString()).to.equal('2024-01-02T23:59:59.999Z')
        expect(gaps[1].start.toISOString()).to.equal('2024-01-11T00:00:00.000Z')
        expect(gaps[1].end.toISOString()).to.equal('2024-01-12T23:59:59.999Z')
    })

    it('returns only a trailing gap when extending an already cached range', () => {
        const start = new Date('2024-01-01T00:00:00.000Z')
        const end = new Date('2024-01-12T00:00:00.000Z')

        const existing = toEntry({
            startDate: '2024-01-01T00:00:00.000Z',
            endDate: '2024-01-10T23:59:59.999Z',
        })

        const gaps = service.calculateDataGaps(start, end, existing)

        expect(gaps).to.have.length(1)
        expect(gaps[0].start.toISOString()).to.equal('2024-01-11T00:00:00.000Z')
        expect(gaps[0].end.toISOString()).to.equal('2024-01-12T23:59:59.999Z')
    })

    it('returns no gaps when requested range is covered within the same UTC days', () => {
        const start = new Date('2024-01-01T12:00:00.000Z')
        const end = new Date('2024-01-10T06:00:00.000Z')

        const existing = toEntry({
            startDate: '2024-01-01T00:00:00.000Z',
            endDate: '2024-01-10T23:59:59.999Z',
        })

        const gaps = service.calculateDataGaps(start, end, existing)

        expect(gaps).to.have.length(0)
    })

    it('deduplicates rows by timestamp while preserving first occurrence', () => {
        const rows = [
            { timestamp: '2024-01-01T00:00:00.000Z', value: '1' },
            { timestamp: '2024-01-01T00:00:00.000Z', value: '2' },
            { timestamp: '2024-01-02T00:00:00.000Z', value: '3' },
        ]

        const deduped = service.deduplicateByTimestamp(rows)

        expect(deduped).to.have.length(2)
        expect(deduped[0].value).to.equal('1')
        expect(deduped[1].value).to.equal('3')
    })

    it('returns only rows that are within the requested date range', () => {
        const result = service.getDataInRange(
            {
                metadata: {
                    prod_name: 'Product',
                    param_short_name: 'param',
                    param_name: 'Parameter',
                    unit: 'unit',
                    begin_time: '2024-01-01T00:00:00.000Z',
                    end_time: '2024-01-10T00:00:00.000Z',
                    lat: 0,
                    lon: 0,
                },
                data: [
                    { timestamp: '2023-12-31T00:00:00.000Z', value: '0' },
                    { timestamp: '2024-01-01T00:00:00.000Z', value: '1' },
                    { timestamp: '2024-01-05T00:00:00.000Z', value: '2' },
                    { timestamp: '2024-01-11T00:00:00.000Z', value: '3' },
                ],
            },
            new Date('2024-01-01T00:00:00.000Z'),
            new Date('2024-01-10T23:59:59.999Z')
        )

        expect(result.data.map(row => row.value)).to.deep.equal(['1', '2'])
    })

    it('treats missing cachedAt as invalid cache', () => {
        const entry = toEntry({ cachedAt: undefined })

        expect(service.isCacheValid(entry)).to.equal(false)
    })

    describe('CSV header persistence and passthrough', () => {
        const testKey = 'test_header_persistence_1.00,%202.00_prod'

        afterEach(async () => {
            await deleteDataByKey(IndexedDbStores.TIME_SERIES, testKey)
        })

        it('persists optional header and reconciliationStatus via storeConsolidatedData', async () => {
            const header: TimeSeriesCsvHeader = {
                entries: [
                    { key: 'prod_name', rawValue: 'GPM_3IMERGHH.07' },
                    { key: 'undef', rawValue: '-9999.9' },
                ],
                hasBlankLineBeforeData: true,
                dataHeaders: ['Timestamp (UTC)', 'Data'],
                omittedKeys: ['unit'],
                omittedConflicts: [{ key: 'unit', values: ['mm/hr', 'm/s'] }],
            }

            await service.storeConsolidatedData({
                cacheKey: testKey,
                variableEntryId: 'GPM_3IMERGHH_07_precipitation',
                environment: 'prod',
                metadata: { prod_name: 'GPM_3IMERGHH.07', undef: '-9999.9' },
                header,
                reconciliationStatus: TimeSeriesReconciliationStatus.StitchedChunks,
                data: [
                    { timestamp: '2024-01-01T00:00:00.000Z', value: '1.0' },
                    { timestamp: '2024-01-02T00:00:00.000Z', value: '2.0' },
                ],
            })

            const stored = await service.getValidCacheEntry(testKey)
            expect(stored).to.exist
            expect(stored?.header).to.deep.equal(header)
            expect(stored?.reconciliationStatus).to.equal(
                TimeSeriesReconciliationStatus.StitchedChunks
            )
        })

        it('preserves header and reconciliationStatus when slicing rows with getDataInRange', () => {
            const header: TimeSeriesCsvHeader = {
                entries: [{ key: 'prod_name', rawValue: 'Product' }],
                hasBlankLineBeforeData: true,
                dataHeaders: ['Timestamp (UTC)', 'Data'],
            }

            const sliced = service.getDataInRange(
                {
                    metadata: toEntry({}).metadata,
                    header,
                    reconciliationStatus:
                        TimeSeriesReconciliationStatus.SingleRequest,
                    data: [
                        { timestamp: '2024-01-01T00:00:00.000Z', value: '1' },
                        { timestamp: '2024-01-05T00:00:00.000Z', value: '2' },
                        { timestamp: '2024-01-11T00:00:00.000Z', value: '3' },
                    ],
                },
                new Date('2024-01-01T00:00:00.000Z'),
                new Date('2024-01-06T00:00:00.000Z')
            )

            expect(sliced.data.map(row => row.value)).to.deep.equal(['1', '2'])
            expect(sliced.header).to.deep.equal(header)
            expect(sliced.reconciliationStatus).to.equal(
                TimeSeriesReconciliationStatus.SingleRequest
            )
        })

        it('remains backward compatible with legacy entries lacking header and reconciliationStatus', async () => {
            await service.storeConsolidatedData({
                cacheKey: testKey,
                variableEntryId: 'legacy_var',
                metadata: { prod_name: 'LegacyProduct' },
                data: [{ timestamp: '2024-01-01T00:00:00.000Z', value: '5' }],
            })

            const stored = await service.getValidCacheEntry(testKey)
            expect(stored).to.exist
            expect(stored?.header).to.be.undefined
            expect(stored?.reconciliationStatus).to.be.undefined
            expect(stored?.metadata.prod_name).to.equal('LegacyProduct')
        })
    })
})
