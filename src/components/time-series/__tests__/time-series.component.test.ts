import { expect, fixture, html, oneEvent, waitUntil } from '@open-wc/testing'
import sinon from 'sinon'
import '../time-series.js'
import { Status, type SubsetJobStatus } from '../../../apis/harmony.api.js'
import { CollectionController } from '../../../controllers/collection.controller.js'
import { HarmonyRequestController } from '../../../controllers/harmony-request.controller.js'
import { TimeSeriesReconciliationStatus } from '../time-series.types.js'

describe('<terra-time-series>', () => {
    afterEach(() => {
        sinon.restore()
    })

    it('should parse JSON variable-entry-ids attribute values', () => {
        const el = document.createElement('terra-time-series') as any

        el.setAttribute('variable-entry-ids', '["A_B_c", "D_E_f"]')

        expect(el.variableEntryIds).to.deep.equal(['A_B_c', 'D_E_f'])
    })

    it('should parse comma-delimited variable-entry-ids attribute values', () => {
        const el = document.createElement('terra-time-series') as any

        el.setAttribute('variable-entry-ids', 'A_B_c, D_E_f, G_H_i')

        expect(el.variableEntryIds).to.deep.equal(['A_B_c', 'D_E_f', 'G_H_i'])
    })

    it('should allow variableEntryIds property assignment', () => {
        const el = document.createElement('terra-time-series') as any

        el.variableEntryIds = ['A_B_c', 'D_E_f']

        expect(el.variableEntryIds).to.deep.equal(['A_B_c', 'D_E_f'])
    })

    it('should default cache to false', () => {
        const el = document.createElement('terra-time-series') as any
        expect(el.cache).to.equal(false)
    })

    it('should set cache to true via property', () => {
        const el = document.createElement('terra-time-series') as any
        el.cache = true
        expect(el.cache).to.equal(true)
    })

    it('should default jobId to undefined', () => {
        const el = document.createElement('terra-time-series') as any
        expect(el.jobId).to.be.undefined
    })

    it('should set jobId via attribute', () => {
        const el = document.createElement('terra-time-series') as any
        el.setAttribute('job-id', 'abc-123')
        expect(el.jobId).to.equal('abc-123')
    })

    it('should call the real Harmony cancelJob endpoint when Cancel is clicked while a job is running', async () => {
        const cancelJobStub = sinon
            .stub(HarmonyRequestController.prototype, 'cancelJob')
            .resolves({} as any)
        sinon.stub(HarmonyRequestController.prototype, 'jobId').get(() => 'job-123')

        const el: any = await fixture(html`<terra-time-series></terra-time-series>`)

        const cancelButton = el.shadowRoot?.querySelector('dialog terra-button')
        expect(cancelButton).to.exist

        cancelButton.click()
        await el.updateComplete

        expect(
            cancelJobStub.calledWith({
                jobId: 'job-123',
                options: { bearerToken: el.bearerToken },
            })
        ).to.be.true
    })

    it('should not call cancelJob when no Harmony job has started', async () => {
        const cancelJobStub = sinon
            .stub(HarmonyRequestController.prototype, 'cancelJob')
            .resolves({} as any)
        sinon.stub(HarmonyRequestController.prototype, 'jobId').get(() => null)

        const el: any = await fixture(html`<terra-time-series></terra-time-series>`)

        const cancelButton = el.shadowRoot?.querySelector('dialog terra-button')
        cancelButton.click()
        await el.updateComplete

        expect(cancelJobStub.called).to.be.false
    })

    it('passes reconciled export series data to <terra-plot-toolbar> after loading', async () => {
        const csvResponse = [
            'prod_name,GPM_3IMERGHH.07',
            'param_short_name,precipitation',
            'unit,mm/hr',
            'undef,-9999.9',
            'mean,1.0000e-01',
            'Request_time,2026-04-01 12:00:00',
            '',
            'Timestamp (UTC),Data',
            '2019-01-01T00:00:00Z,0.10',
            '2019-01-01T01:00:00Z,-9999.9',
            '2019-01-02T00:00:00Z,0.30',
        ].join('\n')

        const completedJob: SubsetJobStatus = {
            jobID: 'job-export-1',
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
                    href: 'https://example.org/proxy-timeseries/export.csv',
                    title: 'CSV',
                    type: 'text/csv',
                },
            ],
        }

        sinon
            .stub(CollectionController.prototype, 'conceptId')
            .get(() => 'C2723754847-GES_DISC')
        sinon
            .stub(HarmonyRequestController.prototype, 'startJob')
            .resolves(completedJob)
        sinon
            .stub(HarmonyRequestController.prototype, 'startPollForJobStatus')
            .returns(undefined)
        sinon.stub(HarmonyRequestController.prototype, 'data').get(() => completedJob)
        sinon
            .stub(globalThis, 'fetch')
            .callsFake(async (input: RequestInfo | URL) => {
                const url = String(input)
                if (url.includes('harmony-link-proxy')) {
                    return new Response(csvResponse, { status: 200 })
                }
                return new Response(JSON.stringify({}), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                })
            })

        const el: any = await fixture(html`<terra-time-series></terra-time-series>`)
        const dataEventPromise = oneEvent(el, 'terra-time-series-data-change')

        el.catalogVariable = {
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
        }
        el.startDate = '2019-01-01T00:00:00Z'
        el.endDate = '2019-01-02T23:59:59Z'
        el.location = '33.9375,-86.9375'

        await dataEventPromise
        await el.updateComplete
        await waitUntil(() => Boolean(el.plotToolbar))

        expect(el.plotToolbar.timeSeriesExportData).to.have.length(1)
        expect(el.plotToolbar.timeSeriesExportData[0].variable.dataFieldId).to.equal(
            'GPM_3IMERGHH_07_precipitation'
        )
        expect(el.plotToolbar.timeSeriesExportData[0].reconciliationStatus).to.equal(
            TimeSeriesReconciliationStatus.SingleRequest
        )
        expect(
            el.plotToolbar.timeSeriesExportData[0].data.map(
                (r: { value: string }) => r.value
            )
        ).to.deep.equal(['0.10', '0.30'])
        expect(
            el.plotToolbar.timeSeriesExportData[0].timeSeries.header?.entries[0]
        ).to.deep.equal({
            key: 'prod_name',
            rawValue: 'GPM_3IMERGHH.07',
        })
    })
})
