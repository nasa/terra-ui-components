import { expect } from '@open-wc/testing'
import sinon from 'sinon'
import type { Variable as CatalogVariable } from '../../browse-variables/browse-variables.types.js'
import { TimeSeriesReconciliationStatus } from '../time-series.types.js'
import {
    buildTimeSeriesCsvFilename,
    buildTimeSeriesExportFiles,
    buildTimeSeriesZipFilename,
    mergeTimeSeriesHeaders,
    parseTimeSeriesCsv,
    reconcileTimeSeriesHeader,
    serializeTimeSeriesCsv,
} from '../time-series-csv.js'

const POINT_TIMESERIES_CSV = [
    'prod_name,GPM_3IMERGHH.07',
    'doi,10.5067/GPM/IMERG/3B-HH/07',
    'param_short_name,precipitation',
    'param_name,Multi-satellite precipitation estimate with gauge calibration',
    'unit,mm/hr',
    'begin_time,2019-01-01 06:00:00',
    'end_time,2019-01-01 07:00:00',
    'lat,33.95',
    'lon,-86.95',
    'lat_resolution,0.1',
    'lon_resolution,0.1',
    'undef,-9999.9',
    'mean,1.2500e-01',
    'Request_time,2026-04-01 12:00:00',
    '',
    'Timestamp (UTC),Data',
    '2019-01-01 06:00:00,0.10',
    '2019-01-01 06:30:00,-9999.9',
    '2019-01-01 07:00:00,0.15',
].join('\n')

const HARMONY_GAS_CSV = [
    'User Start Date:,2009-01-01T00:00:00Z',
    'User End Date:,2009-01-05T23:59:59Z',
    'User Bounding Box:,62, 5, 95, 40',
    'Fill Value:,-9999.9',
    '',
    'time,mean_GPM_3IMERGHH_07_precipitation',
    '2009-01-01T00:30:00.000000000,0.25',
    '2009-01-01T01:00:00.000000000,0.50',
].join('\r\n')

const CLASSIC_G4_CSV = [
    'Title:,"Time Series, Area-Averaged of Multi-satellite precipitation estimate - Early (half-hourly)"',
    'User Start Date:,2003-12-06T00:00:00Z',
    'User End Date:,2004-12-20T23:59:59Z',
    'User Bounding Box:,"33.829,-9.331,33.829,-9.331"',
    'Data Bounding Box:,"33.85,-9.35,33.85,-9.35"',
    'URL to Reproduce Results:,"https://giovanni.gsfc.nasa.gov/giovanni/#service=ArAvTs&starttime=2003-12-06T00:00:00Z&endtime=2004-12-20T23:59:59Z&bbox=33.829,-9.331,33.829,-9.331&data=GPM_3IMERGHHE_07_precipitation"',
    'Fill Value (mean_GPM_3IMERGHHE_07_precipitation):, -9999.9',
    '',
    'time, mean_GPM_3IMERGHHE_07_precipitation',
    '2003-12-06 00:00:00, 0.71',
].join('\n')

const passthroughNormalize = (ts: string) => `NORM:${ts}`

describe('time-series-csv', () => {
    afterEach(() => {
        sinon.restore()
    })
    describe('parseTimeSeriesCsv', () => {
        it('parses point /timeseries CSV preserving ordered header entries, blank line, column headers, and rows', () => {
            const result = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )

            expect(result.header).to.exist
            expect(result.header?.hasBlankLineBeforeData).to.be.true
            expect(result.header?.dataHeaders).to.deep.equal([
                'Timestamp (UTC)',
                'Data',
            ])
            expect(result.header?.entries).to.have.length(14)
            expect(result.header?.entries[0]).to.deep.equal({
                key: 'prod_name',
                rawValue: 'GPM_3IMERGHH.07',
            })
            expect(result.metadata.prod_name).to.equal('GPM_3IMERGHH.07')
            expect(result.metadata.undef).to.equal('-9999.9')
            expect(result.data).to.deep.equal([
                { timestamp: 'NORM:2019-01-01 06:00:00', value: '0.10' },
                { timestamp: 'NORM:2019-01-01 06:30:00', value: '-9999.9' },
                { timestamp: 'NORM:2019-01-01 07:00:00', value: '0.15' },
            ])
        })

        it('parses Harmony GAS CSV with CRLF line endings without truncating unquoted multi-comma bounding boxes', () => {
            const result = parseTimeSeriesCsv(HARMONY_GAS_CSV, passthroughNormalize)

            expect(result.header?.hasBlankLineBeforeData).to.be.true
            expect(result.header?.dataHeaders).to.deep.equal([
                'time',
                'mean_GPM_3IMERGHH_07_precipitation',
            ])
            expect(result.header?.entries).to.deep.equal([
                { key: 'User Start Date:', rawValue: '2009-01-01T00:00:00Z' },
                { key: 'User End Date:', rawValue: '2009-01-05T23:59:59Z' },
                { key: 'User Bounding Box:', rawValue: '62, 5, 95, 40' },
                { key: 'Fill Value:', rawValue: '-9999.9' },
            ])
            expect(result.metadata['User Bounding Box:']).to.equal('62, 5, 95, 40')
            expect(result.data).to.deep.equal([
                { timestamp: 'NORM:2009-01-01T00:30:00.000000000', value: '0.25' },
                { timestamp: 'NORM:2009-01-01T01:00:00.000000000', value: '0.50' },
            ])
        })

        it('parses Classic G4 CSV preserving raw quoted header values while unquoting metadata values', () => {
            const result = parseTimeSeriesCsv(CLASSIC_G4_CSV, passthroughNormalize)

            expect(result.header?.hasBlankLineBeforeData).to.be.true
            expect(result.header?.dataHeaders).to.deep.equal([
                'time',
                'mean_GPM_3IMERGHHE_07_precipitation',
            ])
            expect(result.header?.entries[0]).to.deep.equal({
                key: 'Title:',
                rawValue:
                    '"Time Series, Area-Averaged of Multi-satellite precipitation estimate - Early (half-hourly)"',
            })
            expect(result.header?.entries[6]).to.deep.equal({
                key: 'Fill Value (mean_GPM_3IMERGHHE_07_precipitation):',
                rawValue: ' -9999.9',
            })
            expect(result.metadata['Title:']).to.equal(
                'Time Series, Area-Averaged of Multi-satellite precipitation estimate - Early (half-hourly)'
            )
            expect(result.metadata['User Bounding Box:']).to.equal(
                '33.829,-9.331,33.829,-9.331'
            )
            expect(
                result.metadata['Fill Value (mean_GPM_3IMERGHHE_07_precipitation):']
            ).to.equal('-9999.9')
            expect(result.data).to.deep.equal([
                { timestamp: 'NORM:2003-12-06 00:00:00', value: '0.71' },
            ])
        })
    })

    describe('mergeTimeSeriesHeaders', () => {
        it('returns a copy of incoming header and metadata when no existing source is provided', () => {
            const chunk1 = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )

            const merged = mergeTimeSeriesHeaders(undefined, chunk1)

            expect(merged.header).to.deep.equal(chunk1.header)
            expect(merged.header).to.not.equal(chunk1.header)
            expect(merged.metadata.prod_name).to.equal('GPM_3IMERGHH.07')
        })

        it('keeps matching invariant fields while tolerating differing window-derived and aggregate fields', () => {
            const warnSpy = sinon.spy(console, 'warn')
            const chunk1 = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )
            const chunk2Csv = POINT_TIMESERIES_CSV.replace(
                'begin_time,2019-01-01 06:00:00',
                'begin_time,2019-02-01 00:00:00'
            )
                .replace(
                    'end_time,2019-01-01 07:00:00',
                    'end_time,2019-02-02 00:00:00'
                )
                .replace('mean,1.2500e-01', 'mean,9.8765e-01')
                .replace(
                    'Request_time,2026-04-01 12:00:00',
                    'Request_time,2026-04-01 12:05:00'
                )
            const chunk2 = parseTimeSeriesCsv(chunk2Csv, passthroughNormalize)

            const merged = mergeTimeSeriesHeaders(chunk1, chunk2)

            expect(warnSpy.called).to.be.false
            expect(merged.header?.omittedKeys).to.be.undefined
            expect(merged.header?.omittedConflicts).to.be.undefined
            expect(merged.header?.entries).to.have.length(14)
            expect(merged.metadata.unit).to.equal('mm/hr')
            expect(merged.metadata.lat).to.equal('33.95')
        })

        it('warns, omits conflicting invariant fields, and prevents a third chunk from re-introducing them', () => {
            const warnStub = sinon.stub(console, 'warn')
            const chunk1 = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )
            const chunk2 = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV.replace('unit,mm/hr', 'unit,m/s').replace(
                    'lat,33.95',
                    'lat,34.05'
                ),
                passthroughNormalize
            )
            const chunk3 = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )

            const afterChunk2 = mergeTimeSeriesHeaders(chunk1, chunk2)
            expect(warnStub.callCount).to.equal(2)
            expect(afterChunk2.header?.omittedKeys).to.deep.equal(['unit', 'lat'])
            expect(afterChunk2.header?.omittedConflicts).to.deep.equal([
                { key: 'unit', values: ['mm/hr', 'm/s'] },
                { key: 'lat', values: ['33.95', '34.05'] },
            ])
            expect(
                afterChunk2.header?.entries.some(
                    e => e.key === 'unit' || e.key === 'lat'
                )
            ).to.be.false
            expect(afterChunk2.metadata.unit).to.be.undefined
            expect(afterChunk2.metadata.lat).to.be.undefined

            // Chunk 3 repeats chunk 1's values — previously omitted keys must stay omitted
            const afterChunk3 = mergeTimeSeriesHeaders(afterChunk2, chunk3)
            expect(afterChunk3.header?.omittedKeys).to.deep.equal(['unit', 'lat'])
            expect(
                afterChunk3.header?.entries.some(
                    e => e.key === 'unit' || e.key === 'lat'
                )
            ).to.be.false
            expect(afterChunk3.metadata.unit).to.be.undefined
        })

        it('adopts incoming header structure when merging with a legacy cached entry while still validating invariants', () => {
            const warnStub = sinon.stub(console, 'warn')
            const legacyCache = {
                metadata: {
                    prod_name: 'GPM_3IMERGHH.07',
                    unit: 'cm/hr', // conflicts with incoming 'mm/hr'
                },
            }
            const incoming = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )

            const merged = mergeTimeSeriesHeaders(legacyCache, incoming)

            expect(warnStub.calledOnce).to.be.true
            expect(merged.header).to.exist
            expect(merged.header?.omittedKeys).to.deep.equal(['unit'])
            expect(merged.header?.omittedConflicts).to.deep.equal([
                { key: 'unit', values: ['cm/hr', 'mm/hr'] },
            ])
            expect(merged.header?.entries.some(e => e.key === 'unit')).to.be.false
            expect(merged.metadata.prod_name).to.equal('GPM_3IMERGHH.07')
        })
    })

    describe('reconcileTimeSeriesHeader — point /timeseries', () => {
        const entryValue = (
            entries: Array<{ key: string; rawValue: string }>,
            key: string
        ) => entries.find(entry => entry.key === key)?.rawValue

        it('recomputes begin_time, end_time, and mean while preserving Request_time on single_request', () => {
            const parsed = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )

            const { header, notes } = reconcileTimeSeriesHeader({
                header: parsed.header,
                metadata: parsed.metadata,
                data: [
                    { timestamp: '2019-01-01T06:00:00.000Z', value: '0.10' },
                    { timestamp: '2019-01-01T07:00:00.000Z', value: '0.30' },
                ],
                reconciliationStatus: TimeSeriesReconciliationStatus.SingleRequest,
                exportedAt: new Date('2026-05-01T18:30:45.000Z'),
            })

            expect(entryValue(header.entries, 'begin_time')).to.equal(
                '2019-01-01 06:00:00'
            )
            expect(entryValue(header.entries, 'end_time')).to.equal(
                '2019-01-01 07:00:00'
            )
            expect(entryValue(header.entries, 'mean')).to.equal('2.0000e-01')
            expect(entryValue(header.entries, 'Request_time')).to.equal(
                '2026-04-01 12:00:00'
            )
            expect(notes).to.deep.equal([])
        })

        it('refreshes Request_time and records conflict notes when stitched_chunks or cached_slice', () => {
            const parsed = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )
            const conflictedHeader = {
                ...parsed.header!,
                omittedKeys: ['unit'],
                omittedConflicts: [{ key: 'unit', values: ['mm/hr', 'm/s'] }],
            }

            const { header, notes } = reconcileTimeSeriesHeader({
                header: conflictedHeader,
                metadata: parsed.metadata,
                data: [{ timestamp: '2019-01-01T06:00:00.000Z', value: '0.25' }],
                reconciliationStatus: TimeSeriesReconciliationStatus.StitchedChunks,
                exportedAt: new Date('2026-05-01T18:30:45.000Z'),
            })

            expect(entryValue(header.entries, 'Request_time')).to.equal(
                '2026-05-01 18:30:45'
            )
            expect(notes).to.have.length(1)
            expect(notes[0]).to.include('unit')
            expect(notes[0]).to.include('mm/hr')
            expect(notes[0]).to.include('m/s')
        })

        it('omits mean and records a note when no numeric rows exist', () => {
            const parsed = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )

            const { header, notes } = reconcileTimeSeriesHeader({
                header: parsed.header,
                metadata: parsed.metadata,
                data: [],
                reconciliationStatus: TimeSeriesReconciliationStatus.SingleRequest,
                exportedAt: new Date('2026-05-01T18:30:45.000Z'),
            })

            expect(entryValue(header.entries, 'mean')).to.be.undefined
            expect(notes).to.have.length(1)
            expect(notes[0].toLowerCase()).to.include('mean')
        })
    })

    describe('serializeTimeSeriesCsv', () => {
        it('serializes reconciled headers, blank separator, column headers, ISO rows, and trailing newline', () => {
            const parsed = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )

            const { csv, notes } = serializeTimeSeriesCsv({
                header: parsed.header,
                metadata: parsed.metadata,
                data: [
                    { timestamp: '2019-01-01T06:00:00.000Z', value: '0.10' },
                    { timestamp: '2019-01-01T07:00:00.000Z', value: '0.30' },
                ],
                reconciliationStatus: TimeSeriesReconciliationStatus.SingleRequest,
                exportedAt: new Date('2026-05-01T18:30:45.000Z'),
            })

            expect(notes).to.deep.equal([])
            expect(csv.endsWith('\n')).to.be.true
            const lines = csv.slice(0, -1).split('\n')
            expect(lines[0]).to.equal('prod_name,GPM_3IMERGHH.07')
            expect(lines).to.include('begin_time,2019-01-01 06:00:00')
            expect(lines).to.include('end_time,2019-01-01 07:00:00')
            expect(lines).to.include('mean,2.0000e-01')
            // Blank separator line right before the data column header
            const colHeaderIdx = lines.indexOf('Timestamp (UTC),Data')
            expect(colHeaderIdx).to.be.greaterThan(0)
            expect(lines[colHeaderIdx - 1]).to.equal('')
            expect(lines.slice(colHeaderIdx + 1)).to.deep.equal([
                '2019-01-01T06:00:00.000Z,0.10',
                '2019-01-01T07:00:00.000Z,0.30',
            ])
        })

        it('omits the blank separator when hasBlankLineBeforeData is false and preserves header-only output on empty rows', () => {
            const { csv, notes } = serializeTimeSeriesCsv({
                header: {
                    entries: [
                        { key: 'prod_name', rawValue: 'GPM_3IMERGHH.07' },
                        { key: 'mean', rawValue: '1.0000e-01' },
                    ],
                    hasBlankLineBeforeData: false,
                    dataHeaders: ['Timestamp (UTC)', 'Data'],
                },
                data: [],
                reconciliationStatus: TimeSeriesReconciliationStatus.SingleRequest,
            })

            expect(csv).to.equal('prod_name,GPM_3IMERGHH.07\nTimestamp (UTC),Data\n')
            expect(notes).to.have.length(1)
        })

        it('preserves Harmony GAS comma-only separator lines verbatim across parse and serialize', () => {
            const liveGasCsv = [
                'User Start Date:,2009-01-01T05:00:00.000Z',
                'User End Date:,2009-01-05T23:59:59.999Z',
                'User Bounding Box:,"62, 5, 95, 40"',
                'Fill Value:,-9999.900390625',
                ',',
                'time,mean_GPM_3IMERGHH_07_precipitation',
                '2009-01-01T05:00:00,0.04347233',
            ].join('\n')

            const parsed = parseTimeSeriesCsv(liveGasCsv, ts => `${ts}.000Z`)
            expect(parsed.header?.hasBlankLineBeforeData).to.be.true
            expect(parsed.header?.separatorLine).to.equal(',')

            const { csv, notes } = serializeTimeSeriesCsv({
                header: parsed.header,
                metadata: parsed.metadata,
                data: parsed.data,
                reconciliationStatus: TimeSeriesReconciliationStatus.SingleRequest,
            })

            expect(notes).to.deep.equal([])
            expect(csv).to.equal(
                [
                    'User Start Date:,2009-01-01T05:00:00.000Z',
                    'User End Date:,2009-01-05T23:59:59.999Z',
                    'User Bounding Box:,"62, 5, 95, 40"',
                    'Fill Value:,-9999.900390625',
                    ',',
                    'time,mean_GPM_3IMERGHH_07_precipitation',
                    '2009-01-01T05:00:00.000Z,0.04347233',
                    '',
                ].join('\n')
            )
        })
    })

    describe('reconcileTimeSeriesHeader — GAS and Classic G4 dates & URL', () => {
        const entryValue = (
            entries: Array<{ key: string; rawValue: string }>,
            key: string
        ) => entries.find(entry => entry.key === key)?.rawValue

        it('updates User Start Date and User End Date to the requested UTC range', () => {
            const parsed = parseTimeSeriesCsv(HARMONY_GAS_CSV, passthroughNormalize)

            const { header, notes } = reconcileTimeSeriesHeader({
                header: parsed.header,
                metadata: parsed.metadata,
                data: [
                    { timestamp: '2009-01-02T00:30:00.000Z', value: '0.25' },
                    { timestamp: '2009-01-04T23:30:00.000Z', value: '0.50' },
                ],
                requestedStartDate: '2009-01-02T00:00:00Z',
                requestedEndDate: '2009-01-04',
                reconciliationStatus: TimeSeriesReconciliationStatus.CachedSlice,
            })

            expect(entryValue(header.entries, 'User Start Date:')).to.equal(
                '2009-01-02T00:00:00Z'
            )
            expect(entryValue(header.entries, 'User End Date:')).to.equal(
                '2009-01-04T23:59:59Z'
            )
            expect(entryValue(header.entries, 'User Bounding Box:')).to.equal(
                '62, 5, 95, 40'
            )
            expect(notes).to.deep.equal([])
        })

        it('rewrites starttime and endtime inside Classic G4 URL to Reproduce Results while preserving quotes and other params', () => {
            const parsed = parseTimeSeriesCsv(CLASSIC_G4_CSV, passthroughNormalize)

            const { header, notes } = reconcileTimeSeriesHeader({
                header: parsed.header,
                metadata: parsed.metadata,
                data: [{ timestamp: '2004-01-01T00:00:00.000Z', value: '0.71' }],
                requestedStartDate: '2004-01-01T00:00:00Z',
                requestedEndDate: '2004-06-30T23:59:59Z',
                reconciliationStatus: TimeSeriesReconciliationStatus.CachedSlice,
            })

            expect(entryValue(header.entries, 'User Start Date:')).to.equal(
                '2004-01-01T00:00:00Z'
            )
            expect(entryValue(header.entries, 'User End Date:')).to.equal(
                '2004-06-30T23:59:59Z'
            )
            expect(entryValue(header.entries, 'URL to Reproduce Results:')).to.equal(
                '"https://giovanni.gsfc.nasa.gov/giovanni/#service=ArAvTs&starttime=2004-01-01T00:00:00Z&endtime=2004-06-30T23:59:59Z&bbox=33.829,-9.331,33.829,-9.331&data=GPM_3IMERGHHE_07_precipitation"'
            )
            expect(notes).to.deep.equal([])
        })
    })

    describe('reconcileTimeSeriesHeader — legacy cache fallback', () => {
        it('reconstructs escaped header entries from legacy metadata, reconciles them, and records a note', () => {
            const { header, notes } = reconcileTimeSeriesHeader({
                metadata: {
                    prod_name: 'GPM_3IMERGHH.07',
                    'Title:': 'Time Series, Area-Averaged',
                    begin_time: '2018-01-01 00:00:00',
                    mean: '9.9999e+00',
                },
                data: [
                    { timestamp: '2019-01-01T06:00:00.000Z', value: '0.10' },
                    { timestamp: '2019-01-01T07:00:00.000Z', value: '0.30' },
                ],
                variableName: 'precipitation',
                reconciliationStatus: TimeSeriesReconciliationStatus.CachedExact,
            })

            expect(header.hasBlankLineBeforeData).to.be.true
            expect(header.dataHeaders).to.deep.equal([
                'Timestamp (UTC)',
                'precipitation',
            ])
            expect(header.entries).to.deep.equal([
                { key: 'prod_name', rawValue: 'GPM_3IMERGHH.07' },
                { key: 'Title:', rawValue: '"Time Series, Area-Averaged"' },
                { key: 'begin_time', rawValue: '2019-01-01 06:00:00' },
                { key: 'mean', rawValue: '2.0000e-01' },
            ])
            expect(notes).to.have.length(1)
            expect(notes[0].toLowerCase()).to.include('cached')
        })

        it('falls back to default column headers without a legacy note when neither header nor metadata exist', () => {
            const { header, notes } = reconcileTimeSeriesHeader({
                data: [{ timestamp: '2019-01-01T06:00:00.000Z', value: '0.10' }],
                reconciliationStatus: TimeSeriesReconciliationStatus.SingleRequest,
            })

            expect(header.entries).to.deep.equal([])
            expect(header.dataHeaders).to.deep.equal(['Timestamp (UTC)', 'Data'])
            expect(notes).to.deep.equal([])
        })
    })

    describe('buildTimeSeriesCsvFilename', () => {
        it('formats variable, location, and ISO date range into a deterministic .csv filename', () => {
            expect(
                buildTimeSeriesCsvFilename({
                    variableId: 'GPM_3IMERGHH_07_precipitation',
                    location: '33.9375,-86.9375',
                    startDate: '2019-01-01T06:00:00Z',
                    endDate: '2019-03-01T18:30:00Z',
                })
            ).to.equal(
                'GPM_3IMERGHH_07_precipitation_33.9375_-86.9375_2019-01-01_to_2019-03-01.csv'
            )
        })

        it('normalizes slash dates and sanitizes path-unsafe characters with a safe fallback variable name', () => {
            expect(
                buildTimeSeriesCsvFilename({
                    variableId: 'var/with:bad chars',
                    location: '62, 5, 95, 40',
                    startDate: '01/01/2009',
                    endDate: '01/05/2009',
                })
            ).to.equal('var_with_bad_chars_62_5_95_40_2009-01-01_to_2009-01-05.csv')

            expect(buildTimeSeriesCsvFilename({})).to.equal('time-series-data.csv')
        })
    })

    describe('buildTimeSeriesZipFilename', () => {
        it('defaults prefix to time-series for multi-variable archives', () => {
            expect(
                buildTimeSeriesZipFilename({
                    location: '62,5,95,40',
                    startDate: '01/01/2009',
                    endDate: '01/05/2009',
                })
            ).to.equal('time-series_62_5_95_40_2009-01-01_to_2009-01-05.zip')

            expect(buildTimeSeriesZipFilename({})).to.equal('time-series.zip')
        })

        it('uses variableId as prefix when a single variable is zipped alongside CSV_Notes.txt', () => {
            expect(
                buildTimeSeriesZipFilename({
                    variableId: 'GPM_3IMERGHH_07_precipitation',
                    location: '33.9375,-86.9375',
                    startDate: '2019-01-01T06:00:00Z',
                    endDate: '2019-03-01T18:30:00Z',
                })
            ).to.equal(
                'GPM_3IMERGHH_07_precipitation_33.9375_-86.9375_2019-01-01_to_2019-03-01.zip'
            )
        })
    })

    describe('buildTimeSeriesExportFiles', () => {
        const makeVariable = (id: string, shortName = 'precipitation') =>
            ({
                dataFieldId: id,
                dataFieldShortName: shortName,
                dataFieldAccessName: shortName,
            }) as CatalogVariable

        it('returns a single CSV entry without CSV_Notes.txt for a clean single-variable export', () => {
            const parsed = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )
            const exportedAt = new Date('2026-05-01T18:30:45.000Z')

            const result = buildTimeSeriesExportFiles({
                series: [
                    {
                        variable: makeVariable('GPM_3IMERGHH_07_precipitation'),
                        timeSeries: parsed,
                        data: [
                            {
                                timestamp: '2019-01-01T06:00:00.000Z',
                                value: '0.10',
                            },
                        ],
                        reconciliationStatus:
                            TimeSeriesReconciliationStatus.SingleRequest,
                    },
                ],
                location: '33.9375,-86.9375',
                startDate: '2019-01-01T06:00:00Z',
                endDate: '2019-01-01T07:00:00Z',
                exportedAt,
            })

            expect(result.files).to.have.length(1)
            expect(result.files[0].filename).to.equal(
                'GPM_3IMERGHH_07_precipitation_33.9375_-86.9375_2019-01-01_to_2019-01-01.csv'
            )
            expect(result.files[0].modifiedAt).to.equal(exportedAt)
            expect(result.files[0].content).to.be.a('string')
            expect(result.zipFilename).to.equal(
                'GPM_3IMERGHH_07_precipitation_33.9375_-86.9375_2019-01-01_to_2019-01-01.zip'
            )
        })

        it('appends CSV_Notes.txt when a series emits reconciliation caveats (triggering zip for >1 files)', () => {
            const parsed = parseTimeSeriesCsv(
                POINT_TIMESERIES_CSV,
                passthroughNormalize
            )
            parsed.header = {
                ...parsed.header!,
                omittedKeys: ['unit'],
                omittedConflicts: [{ key: 'unit', values: ['mm/hr', 'm/s'] }],
            }

            const result = buildTimeSeriesExportFiles({
                series: [
                    {
                        variable: makeVariable('GPM_3IMERGHH_07_precipitation'),
                        timeSeries: parsed,
                        data: [
                            {
                                timestamp: '2019-01-01T06:00:00.000Z',
                                value: '0.10',
                            },
                        ],
                        reconciliationStatus:
                            TimeSeriesReconciliationStatus.StitchedChunks,
                    },
                ],
                location: '33.9375,-86.9375',
                startDate: '2019-01-01',
                endDate: '2019-01-02',
            })

            expect(result.files).to.have.length(2)
            expect(result.files[1].filename).to.equal('CSV_Notes.txt')
            const notesText = result.files[1].content as string
            expect(notesText).to.include(result.files[0].filename)
            expect(notesText).to.include('unit')
            expect(notesText).to.include('mm/hr')
            expect(notesText).to.include('m/s')
            expect(notesText.endsWith('\n')).to.be.true
        })

        it('deduplicates colliding filenames and uses time-series zip prefix for multi-variable exports', () => {
            const parsed = parseTimeSeriesCsv(HARMONY_GAS_CSV, passthroughNormalize)

            const result = buildTimeSeriesExportFiles({
                series: [
                    {
                        variable: makeVariable('GPM_3IMERGHH_07_precipitation'),
                        timeSeries: parsed,
                        data: [
                            {
                                timestamp: '2009-01-01T00:30:00.000Z',
                                value: '0.25',
                            },
                        ],
                        reconciliationStatus:
                            TimeSeriesReconciliationStatus.SingleRequest,
                    },
                    {
                        variable: makeVariable('GPM_3IMERGHH_07_precipitation'),
                        timeSeries: parsed,
                        data: [
                            {
                                timestamp: '2009-01-01T01:00:00.000Z',
                                value: '0.50',
                            },
                        ],
                        reconciliationStatus:
                            TimeSeriesReconciliationStatus.SingleRequest,
                    },
                ],
                location: '62,5,95,40',
                startDate: '01/01/2009',
                endDate: '01/05/2009',
            })

            expect(result.files.map(file => file.filename)).to.deep.equal([
                'GPM_3IMERGHH_07_precipitation_62_5_95_40_2009-01-01_to_2009-01-05.csv',
                'GPM_3IMERGHH_07_precipitation_62_5_95_40_2009-01-01_to_2009-01-05_2.csv',
            ])
            expect(result.zipFilename).to.equal(
                'time-series_62_5_95_40_2009-01-01_to_2009-01-05.zip'
            )
        })
    })
})
