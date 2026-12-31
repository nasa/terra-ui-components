import { expect, fixture, html, waitUntil } from '@open-wc/testing'
import sinon from 'sinon'
import type { Variable } from '../../browse-variables/browse-variables.types.js'
import {
    type TimeSeriesExportSeries,
    TimeSeriesReconciliationStatus,
} from '../../time-series/time-series.types.js'
import { parseTimeSeriesCsv } from '../../time-series/time-series-csv.js'
import type TerraPlotToolbar from '../plot-toolbar.component.js'
import '../plot-toolbar.js'

const textDecoder = new TextDecoder()

const POINT_CSV = [
    'prod_name,GPM_3IMERGHH.07',
    'param_short_name,precipitation',
    'unit,mm/hr',
    'begin_time,2019-01-01 00:00:00',
    'end_time,2019-01-02 00:00:00',
    'undef,-9999.9',
    'mean,1.0000e-01',
    'Request_time,2026-04-01 12:00:00',
    '',
    'Timestamp (UTC),Data',
    '2019-01-01 00:00:00,0.10',
    '2019-01-02 00:00:00,0.30',
].join('\n')

const GAS_CSV = [
    'User Start Date:,2019-01-01T00:00:00Z',
    'User End Date:,2019-01-02T23:59:59Z',
    'User Bounding Box:,62, 5, 95, 40',
    'Fill Value:,-9999.9',
    '',
    'time,mean_VAR_B_temp',
    '2019-01-01T00:00:00.000Z,280.5',
].join('\n')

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
        dataProductDescriptionUrl: 'https://example.org/product',
        dataFieldDescriptionUrl: 'https://example.org/field',
        dataProductInstrumentShortName: 'GPM',
        ...overrides,
    }
}

async function readZipEntries(
    blob: Blob
): Promise<Array<{ filename: string; text: string }>> {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const view = new DataView(bytes.buffer)
    const eocdOffset = bytes.byteLength - 22
    expect(view.getUint32(eocdOffset, true)).to.equal(0x06054b50)

    const entryCount = view.getUint16(eocdOffset + 10, true)
    let cursor = view.getUint32(eocdOffset + 16, true)
    const entries: Array<{ filename: string; text: string }> = []

    for (let i = 0; i < entryCount; i++) {
        const method = view.getUint16(cursor + 10, true)
        const compressedSize = view.getUint32(cursor + 20, true)
        const nameLength = view.getUint16(cursor + 28, true)
        const extraLength = view.getUint16(cursor + 30, true)
        const commentLength = view.getUint16(cursor + 32, true)
        const localOffset = view.getUint32(cursor + 42, true)
        const filename = textDecoder.decode(
            bytes.subarray(cursor + 46, cursor + 46 + nameLength)
        )

        const localNameLength = view.getUint16(localOffset + 26, true)
        const localExtraLength = view.getUint16(localOffset + 28, true)
        const payloadStart = localOffset + 30 + localNameLength + localExtraLength
        const rawPayload = bytes.subarray(payloadStart, payloadStart + compressedSize)

        let content: Uint8Array
        if (method === 0) {
            content = rawPayload
        } else {
            const decompressedStream = new Blob([new Uint8Array(rawPayload)])
                .stream()
                .pipeThrough(new DecompressionStream('deflate-raw'))
            content = new Uint8Array(
                await new Response(decompressedStream).arrayBuffer()
            )
        }

        entries.push({ filename, text: textDecoder.decode(content) })
        cursor += 46 + nameLength + extraLength + commentLength
    }

    return entries
}

function stubDownloads() {
    let downloadedBlob: Blob | undefined
    let downloadedFilename: string | undefined

    const createUrlStub = sinon
        .stub(URL, 'createObjectURL')
        .callsFake((obj: Blob | MediaSource) => {
            downloadedBlob = obj as Blob
            return 'blob:plot-toolbar-test'
        })
    const revokeUrlStub = sinon.stub(URL, 'revokeObjectURL')
    const clickStub = sinon
        .stub(HTMLAnchorElement.prototype, 'click')
        .callsFake(function (this: HTMLAnchorElement) {
            downloadedFilename = this.download
        })

    return {
        createUrlStub,
        revokeUrlStub,
        clickStub,
        getBlob: () => downloadedBlob,
        getFilename: () => downloadedFilename,
    }
}

function findCsvDownloadButton(el: TerraPlotToolbar): HTMLElement {
    const buttons = Array.from(
        el.shadowRoot!.querySelectorAll<HTMLElement>('terra-button')
    )
    const button = buttons.find(btn => btn.textContent?.includes('CSV'))
    expect(button, 'CSV download button should exist').to.exist
    return button!
}

async function mountToolbar(options: {
    variable: Variable
    location?: string
    startDate?: string
    endDate?: string
    timeSeriesExportData?: TimeSeriesExportSeries[]
    timeSeriesData?: Array<{ x: unknown[]; y: unknown[] }>
}): Promise<TerraPlotToolbar> {
    const el = await fixture<TerraPlotToolbar>(html`
        <terra-plot-toolbar
            .catalogVariable=${options.variable}
            .location=${options.location ?? ''}
            .startDate=${options.startDate ?? ''}
            .endDate=${options.endDate ?? ''}
            .timeSeriesExportData=${options.timeSeriesExportData}
            .timeSeriesData=${options.timeSeriesData as TerraPlotToolbar['timeSeriesData']}
            .showLocation=${false}
        ></terra-plot-toolbar>
    `)
    await el.updateComplete
    return el
}

describe('<terra-plot-toolbar>', () => {
    beforeEach(() => {
        sinon.stub(globalThis, 'fetch').callsFake(async () => {
            return new Response(JSON.stringify({}), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            })
        })
    })

    afterEach(() => {
        sinon.restore()
    })

    describe('CSV and ZIP exports via timeSeriesExportData', () => {
        it('downloads a single headed .csv file and revokes the object URL for a clean single-variable export', async () => {
            const downloads = stubDownloads()
            const variable = makeVariable()
            const parsed = parseTimeSeriesCsv(POINT_CSV, ts =>
                ts.includes('T') ? ts : `${ts.replace(' ', 'T')}.000Z`
            )

            const el = await mountToolbar({
                variable,
                location: '33.9375,-86.9375',
                startDate: '2019-01-01T00:00:00Z',
                endDate: '2019-01-02T23:59:59Z',
                timeSeriesExportData: [
                    {
                        variable,
                        timeSeries: parsed,
                        data: [
                            {
                                timestamp: '2019-01-01T00:00:00.000Z',
                                value: '0.10',
                            },
                            {
                                timestamp: '2019-01-02T00:00:00.000Z',
                                value: '0.30',
                            },
                        ],
                        reconciliationStatus:
                            TimeSeriesReconciliationStatus.SingleRequest,
                    },
                ],
            })

            const csvButton = findCsvDownloadButton(el)
            expect(csvButton.textContent).to.not.include('ZIP')
            csvButton.click()

            await waitUntil(() => downloads.clickStub.calledOnce)

            expect(downloads.getFilename()).to.equal(
                'GPM_3IMERGHH_07_precipitation_33.9375_-86.9375_2019-01-01_to_2019-01-02.csv'
            )
            expect(downloads.getBlob()?.type).to.equal('text/csv;charset=utf-8;')
            expect(
                downloads.revokeUrlStub.calledOnceWithExactly(
                    'blob:plot-toolbar-test'
                )
            ).to.be.true

            const csvText = await downloads.getBlob()!.text()
            expect(csvText).to.include('prod_name,GPM_3IMERGHH.07\n')
            expect(csvText).to.include('mean,2.0000e-01\n')
            expect(csvText).to.include('\n\nTimestamp (UTC),Data\n')
            expect(csvText).to.include('2019-01-01T00:00:00.000Z,0.10\n')
            expect(csvText.endsWith('\n')).to.be.true
        })

        it('bundles a single variable into a .zip with CSV_Notes.txt when reconciliation caveats exist', async () => {
            const downloads = stubDownloads()
            const variable = makeVariable()
            const parsed = parseTimeSeriesCsv(POINT_CSV, ts =>
                ts.includes('T') ? ts : `${ts.replace(' ', 'T')}.000Z`
            )
            parsed.header = {
                ...parsed.header!,
                omittedKeys: ['unit'],
                omittedConflicts: [{ key: 'unit', values: ['mm/hr', 'm/s'] }],
            }

            const el = await mountToolbar({
                variable,
                location: '33.9375,-86.9375',
                startDate: '2019-01-01',
                endDate: '2019-01-02',
                timeSeriesExportData: [
                    {
                        variable,
                        timeSeries: parsed,
                        data: [
                            {
                                timestamp: '2019-01-01T00:00:00.000Z',
                                value: '0.10',
                            },
                        ],
                        reconciliationStatus:
                            TimeSeriesReconciliationStatus.StitchedChunks,
                    },
                ],
            })

            findCsvDownloadButton(el).click()
            await waitUntil(() => downloads.clickStub.calledOnce)

            expect(downloads.getFilename()).to.equal(
                'GPM_3IMERGHH_07_precipitation_33.9375_-86.9375_2019-01-01_to_2019-01-02.zip'
            )
            expect(downloads.getBlob()?.type).to.equal('application/zip')

            const zipEntries = await readZipEntries(downloads.getBlob()!)
            expect(zipEntries.map(e => e.filename)).to.deep.equal([
                'GPM_3IMERGHH_07_precipitation_33.9375_-86.9375_2019-01-01_to_2019-01-02.csv',
                'CSV_Notes.txt',
            ])
            expect(zipEntries[1].text).to.include('unit')
            expect(zipEntries[1].text).to.include('mm/hr')
            expect(zipEntries[1].text).to.include('m/s')
        })

        it('labels the button CSV (ZIP) and downloads one headed CSV per variable in a .zip for multi-variable exports', async () => {
            const downloads = stubDownloads()
            const varA = makeVariable({ dataFieldId: 'VAR_A_precip' })
            const varB = makeVariable({
                dataFieldId: 'VAR_B_temp',
                dataFieldShortName: 'temp',
            })
            const parsedA = parseTimeSeriesCsv(POINT_CSV, ts =>
                ts.includes('T') ? ts : `${ts.replace(' ', 'T')}.000Z`
            )
            const parsedB = parseTimeSeriesCsv(GAS_CSV, ts => ts)

            const exportSeries: TimeSeriesExportSeries[] = [
                {
                    variable: varA,
                    timeSeries: parsedA,
                    data: [{ timestamp: '2019-01-01T00:00:00.000Z', value: '0.10' }],
                    reconciliationStatus:
                        TimeSeriesReconciliationStatus.SingleRequest,
                },
                {
                    variable: varB,
                    timeSeries: parsedB,
                    data: [{ timestamp: '2019-01-01T00:00:00.000Z', value: '280.5' }],
                    reconciliationStatus:
                        TimeSeriesReconciliationStatus.SingleRequest,
                },
            ]

            const el = await mountToolbar({
                variable: varA,
                location: '62,5,95,40',
                startDate: '2019-01-01',
                endDate: '2019-01-02',
                timeSeriesExportData: exportSeries,
            })

            const csvButton = findCsvDownloadButton(el)
            expect(csvButton.textContent).to.include('CSV (ZIP)')
            csvButton.click()

            await waitUntil(() => downloads.clickStub.calledOnce)

            expect(downloads.getFilename()).to.equal(
                'time-series_62_5_95_40_2019-01-01_to_2019-01-02.zip'
            )
            expect(downloads.getBlob()?.type).to.equal('application/zip')

            const zipEntries = await readZipEntries(downloads.getBlob()!)
            expect(zipEntries.map(e => e.filename)).to.deep.equal([
                'VAR_A_precip_62_5_95_40_2019-01-01_to_2019-01-02.csv',
                'VAR_B_temp_62_5_95_40_2019-01-01_to_2019-01-02.csv',
            ])
            expect(zipEntries[0].text).to.include('prod_name,GPM_3IMERGHH.07\n')
            expect(zipEntries[1].text).to.include(
                'User Bounding Box:,62, 5, 95, 40\n'
            )
        })
    })

    describe('standalone timeSeriesData fallback and accessibility', () => {
        it('exports traces via serializeCsv with EOF newline, sanitized filename, and object URL revocation', async () => {
            const downloads = stubDownloads()
            const variable = makeVariable({ dataFieldId: 'STANDALONE_VAR' })

            const el = await mountToolbar({
                variable,
                location: '62,5,95,40',
                startDate: '01/01/2009',
                endDate: '01/05/2009',
                timeSeriesData: [
                    {
                        x: ['2009-01-01T00:00:00Z', '2009-01-02T00:00:00Z'],
                        y: [1.25, 2.5],
                    },
                ],
            })

            findCsvDownloadButton(el).click()
            await waitUntil(() => downloads.clickStub.calledOnce)

            expect(downloads.getFilename()).to.equal(
                'STANDALONE_VAR_62_5_95_40_2009-01-01_to_2009-01-05.csv'
            )
            expect(
                downloads.revokeUrlStub.calledOnceWithExactly(
                    'blob:plot-toolbar-test'
                )
            ).to.be.true
            const csvText = await downloads.getBlob()!.text()
            expect(csvText).to.equal(
                'x,y\n2009-01-01T00:00:00Z,1.25\n2009-01-02T00:00:00Z,2.5\n'
            )
        })

        it('no-ops cleanly without throwing when standalone timeSeriesData traces are empty', async () => {
            const downloads = stubDownloads()
            const variable = makeVariable()

            const el = await mountToolbar({
                variable,
                timeSeriesData: [{ x: [], y: [] }],
            })

            findCsvDownloadButton(el).click()
            await el.updateComplete

            expect(downloads.createUrlStub.called).to.be.false
            expect(downloads.clickStub.called).to.be.false
        })

        it('passes axe accessibility checks in multi-variable CSV (ZIP) mode', async () => {
            const varA = makeVariable({ dataFieldId: 'VAR_A_precip' })
            const varB = makeVariable({ dataFieldId: 'VAR_B_temp' })
            const parsed = parseTimeSeriesCsv(POINT_CSV, ts => ts)

            const el = await mountToolbar({
                variable: varA,
                location: '33.9375,-86.9375',
                startDate: '2019-01-01',
                endDate: '2019-01-02',
                timeSeriesExportData: [
                    {
                        variable: varA,
                        timeSeries: parsed,
                        data: [],
                        reconciliationStatus:
                            TimeSeriesReconciliationStatus.SingleRequest,
                    },
                    {
                        variable: varB,
                        timeSeries: parsed,
                        data: [],
                        reconciliationStatus:
                            TimeSeriesReconciliationStatus.SingleRequest,
                    },
                ],
            })

            // Ignore pre-existing nested-interactive on <terra-button> (host sets role="button" around shadow <button>)
            await expect(el).to.be.accessible({
                ignoredRules: ['nested-interactive'],
            })
        })
    })
})
