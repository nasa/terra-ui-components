import { expect, fixture, html, waitUntil } from '@open-wc/testing'
import sinon from 'sinon'
import '../time-series.js'
import { CollectionController } from '../../../controllers/collection.controller.js'
import { HarmonyRequestController } from '../../../controllers/harmony-request.controller.js'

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

    describe('no-area bounding box location (Bugzilla #56334)', () => {
        const catalogVariable: any = {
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

        function stubCollectionConceptId() {
            return sinon
                .stub(CollectionController.prototype, 'conceptId')
                .get(() => 'C2723754847-GES_DISC')
        }

        function stubStartJob() {
            return sinon
                .stub(HarmonyRequestController.prototype, 'startJob')
                .resolves({ jobID: 'job-123' } as any)
        }

        afterEach(() => {
            sinon.restore()
        })

        it('builds a point request (no `average=area`) when the location is a bounding box with no area', async () => {
            stubCollectionConceptId()
            const startJobStub = stubStartJob()

            const el: any = await fixture(
                html`<terra-time-series></terra-time-series>`
            )
            el.catalogVariable = catalogVariable
            el.startDate = '2019-01-01T00:00:00Z'
            el.endDate = '2019-01-02T00:00:00Z'
            // No-area bounding box: north=south, east=west — should be treated as a point
            el.location = '62,5,62,5'
            await el.updateComplete

            await waitUntil(() => startJobStub.called, 'startJob was not called', {
                timeout: 2000,
            })

            const request = startJobStub.firstCall.args[0].harmonyRequest
            // point= is `lng,lat` per HarmonyRequest.params
            expect(request.params).to.include('point=62%2C5')
            expect(request.params).to.not.include('average=')
            expect(request.params).to.not.include('subset=lat')
            expect(request.params).to.not.include('subset=lon')
        })

        it('still builds an area-averaged request for a bounding box that has real area', async () => {
            stubCollectionConceptId()
            const startJobStub = stubStartJob()

            const el: any = await fixture(
                html`<terra-time-series></terra-time-series>`
            )
            el.catalogVariable = catalogVariable
            el.startDate = '2019-01-01T00:00:00Z'
            el.endDate = '2019-01-02T00:00:00Z'
            el.location = '62,5,95,40'
            await el.updateComplete

            await waitUntil(() => startJobStub.called, 'startJob was not called', {
                timeout: 2000,
            })

            const request = startJobStub.firstCall.args[0].harmonyRequest
            expect(request.params).to.include('average=area')
            expect(request.params).to.include('subset=lat')
            expect(request.params).to.include('subset=lon')
            expect(request.params).to.not.include('point=')
        })
    })
})
