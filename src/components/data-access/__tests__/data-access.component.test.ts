import { expect, fixture, html } from '@open-wc/testing'
import sinon from 'sinon'
import giovanniApi from '../../../apis/giovanni.api.js'
import '../data-access.js'

describe('<terra-data-access>', () => {
    beforeEach(() => {
        sinon.stub(giovanniApi, 'getConfiguredVariables').resolves([])
        sinon.stub(giovanniApi, 'getShapeFiles').resolves([])
    })

    afterEach(() => {
        sinon.restore()
    })

    it('should render a component', async () => {
        const el = await fixture(html`<terra-data-access></terra-data-access>`)

        expect(el).to.exist
    })

    it('should render core filter controls and results summary', async () => {
        const el: any = await fixture(html`<terra-data-access></terra-data-access>`)

        const searchInput = el.shadowRoot?.querySelector('.search-input')
        const spatialButton = Array.from(
            el.shadowRoot?.querySelectorAll('.filter-btn span') ?? []
        ).find(node => node.textContent?.includes('Spatial Area'))
        const dateButton = Array.from(
            el.shadowRoot?.querySelectorAll('.filter-btn span') ?? []
        ).find(node => node.textContent?.includes('Date Range'))
        const resultsInfo = el.shadowRoot?.querySelector('.results-info')

        expect(searchInput).to.exist
        expect(spatialButton).to.exist
        expect(dateButton).to.exist
        expect(resultsInfo?.textContent).to.include('files selected')
    })

    it('removes the spatial filter when the picker is cleared', async () => {
        const el = await fixture<HTMLElementTagNameMap['terra-data-access']>(
            html`<terra-data-access></terra-data-access>`
        )
        const picker = el.shadowRoot!.querySelector('terra-spatial-picker')!
        picker.setValue('10,20')
        expect(el.searchParams.location).to.exist

        picker.clear()

        expect(el.searchParams.location).to.be.null
    })

    it('should not render cloud cover filter until cloudCoverRange exists', async () => {
        const el: any = await fixture(html`<terra-data-access></terra-data-access>`)

        const cloudLabelBefore = Array.from(
            el.shadowRoot?.querySelectorAll('.filter-btn span') ?? []
        ).find(node => node.textContent?.includes('Cloud Cover'))

        expect(cloudLabelBefore).to.not.exist

        el.cloudCoverRange = { min: 0, max: 100 }
        el.requestUpdate()
        await el.updateComplete

        const cloudLabelAfter = Array.from(
            el.shadowRoot?.querySelectorAll('.filter-btn span') ?? []
        ).find(node => node.textContent?.includes('Cloud Cover'))

        expect(cloudLabelAfter).to.exist
    })

    it('should render selected date range text and clear control when dates are set', async () => {
        const el: any = await fixture(html`<terra-data-access></terra-data-access>`)

        el.searchParams = {
            ...el.searchParams,
            startDate: '2024-01-01T00:00:00.000Z',
            endDate: '2024-01-03T00:00:00.000Z',
        }
        await el.updateComplete

        const labels = Array.from(
            el.shadowRoot?.querySelectorAll('.filter-btn span') ?? []
        ).map(node => node.textContent?.trim() ?? '')
        const hasNonDefaultDateLabel = labels.some(
            text => text !== 'Date Range' && text.includes('2024')
        )
        const clearDateButton = el.shadowRoot?.querySelector(
            'button[aria-label="Clear date range"]'
        )

        expect(hasNonDefaultDateLabel).to.be.true
        expect(clearDateButton).to.exist
    })

    it('should not query CMR and should resolve empty rows when collectionEntryId/collectionConceptId are not yet known', async () => {
        const el: any = await fixture(html`<terra-data-access></terra-data-access>`)
        await el.updateComplete

        // Force (re)initialization of the grid's datasource, as if the grid
        // became visible before the subsetter resolved collection metadata.
        el._gridInitialized = false
        await el.firstVisible()

        const datasource = el.gridRef.value?.datasource
        expect(datasource).to.exist

        let successArgs: [unknown[], number] | undefined
        let failCalled = false

        await datasource.getRows({
            startRow: 0,
            endRow: 50,
            sortModel: [],
            successCallback: (rows: unknown[], lastRow: number) => {
                successArgs = [rows, lastRow]
            },
            failCallback: () => {
                failCalled = true
            },
        })

        expect(failCalled).to.be.false
        expect(successArgs).to.deep.equal([[], 0])
        expect(el.loading).to.be.false
    })

    it('recomputes collectionEntryId when short-name/version change after the first collection has already loaded', async () => {
        const el: any = await fixture(html`<terra-data-access></terra-data-access>`)

        el.shortName = 'FIRST_COLLECTION'
        el.version = '1'
        await el.updateComplete

        expect(el.collectionEntryId).to.equal('FIRST_COLLECTION_1')

        el.shortName = 'SECOND_COLLECTION'
        el.version = '2'
        await el.updateComplete

        expect(el.collectionEntryId).to.equal('SECOND_COLLECTION_2')
    })

    it('should render footer content in footer slot when footerSlot is enabled', async () => {
        const el: any = await fixture(html`<terra-data-access></terra-data-access>`)

        expect(el.shadowRoot?.querySelector('[slot="footer"]')).to.not.exist

        el.footerSlot = true
        await el.updateComplete

        const footerContainer = el.shadowRoot?.querySelector('[slot="footer"]')
        expect(footerContainer).to.exist
        expect(footerContainer?.textContent).to.include('Download Options')
    })
})
