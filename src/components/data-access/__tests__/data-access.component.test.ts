import { expect, fixture, html } from '@open-wc/testing'
import sinon from 'sinon'
import giovanniApi from '../../../apis/giovanni.api.js'
import { LatLng } from '../../map/models/LatLng.js'
import { MapEventType } from '../../map/type.js'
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

    it('clears the spatial button UI and picker when clicking the spatial clear badge', async () => {
        const el = await fixture<HTMLElementTagNameMap['terra-data-access']>(
            html`<terra-data-access></terra-data-access>`
        )
        await el.updateComplete

        const purgeSpy = sinon.spy()
        sinon
            .stub(el.gridRef.value!, 'getGridApi')
            .returns({ purgeInfiniteCache: purgeSpy } as any)

        const picker = el.shadowRoot!.querySelector('terra-spatial-picker')!
        picker.setValue('-10, 10, 10, 30')
        await el.updateComplete
        await picker.updateComplete

        const getSpatialBtn = () =>
            el.shadowRoot!.querySelector<HTMLButtonElement>('.filter .filter-btn')!
        const getClearBtn = () =>
            el.shadowRoot!.querySelector<HTMLButtonElement>(
                'button[aria-label="Clear spatial filter"]'
            )

        expect(getSpatialBtn().querySelector('span')?.textContent?.trim()).to.equal(
            '10.00, -10.00, 30.00, 10.00'
        )
        expect(getSpatialBtn().classList.contains('active')).to.be.true
        expect(getClearBtn()).to.exist
        expect(picker.terraInput.value).to.not.equal('')

        purgeSpy.resetHistory()
        getClearBtn()!.click()
        await el.updateComplete
        await picker.updateComplete

        expect(el.searchParams.location).to.be.null
        expect(getSpatialBtn().querySelector('span')?.textContent?.trim()).to.equal(
            'Spatial Area'
        )
        expect(getSpatialBtn().classList.contains('active')).to.be.false
        expect(getClearBtn()).to.not.exist
        expect(picker.terraInput.value).to.equal('')
        expect(picker.initialValue).to.equal('')
        expect(picker.shadowRoot?.querySelector('[part="clear-btn"]')).to.not.exist
        expect(purgeSpy.calledOnce).to.be.true
    })

    it('clears searchParams.location via the spatial clear badge when the picker has no value', async () => {
        const el = await fixture<HTMLElementTagNameMap['terra-data-access']>(
            html`<terra-data-access></terra-data-access>`
        )
        await el.updateComplete

        const purgeSpy = sinon.spy()
        sinon
            .stub(el.gridRef.value!, 'getGridApi')
            .returns({ purgeInfiniteCache: purgeSpy } as any)

        el.searchParams = {
            ...el.searchParams,
            location: {
                type: MapEventType.POINT,
                latLng: new LatLng(10, 20),
                cause: 'draw',
            },
        }
        await el.updateComplete

        const spatialBtn =
            el.shadowRoot!.querySelector<HTMLButtonElement>('.filter .filter-btn')!
        const clearBtn = el.shadowRoot!.querySelector<HTMLButtonElement>(
            'button[aria-label="Clear spatial filter"]'
        )!
        clearBtn.click()
        await el.updateComplete

        expect(el.searchParams.location).to.be.null
        expect(spatialBtn.querySelector('span')?.textContent?.trim()).to.equal(
            'Spatial Area'
        )
        expect(
            el.shadowRoot!.querySelector('button[aria-label="Clear spatial filter"]')
        ).to.not.exist
        expect(purgeSpy.calledOnce).to.be.true
    })

    it('clears the date range button UI and date picker when clicking the date clear badge', async () => {
        const el = await fixture<HTMLElementTagNameMap['terra-data-access']>(
            html`<terra-data-access></terra-data-access>`
        )
        await el.updateComplete

        const purgeSpy = sinon.spy()
        sinon
            .stub(el.gridRef.value!, 'getGridApi')
            .returns({ purgeInfiniteCache: purgeSpy } as any)

        const datePicker = el.shadowRoot!.querySelector('terra-date-picker')!
        datePicker.dispatchEvent(
            new CustomEvent('terra-date-range-change', {
                detail: { startDate: '2024-01-01', endDate: '2024-01-03' },
                bubbles: true,
                composed: true,
            })
        )
        await el.updateComplete
        await datePicker.updateComplete

        const getDateBtn = () =>
            el.shadowRoot!.querySelector<HTMLButtonElement>(
                '.toggle-row > terra-dropdown > .filter-btn'
            )!
        const getClearBtn = () =>
            el.shadowRoot!.querySelector<HTMLButtonElement>(
                'button[aria-label="Clear date range"]'
            )
        const getDateInputs = () =>
            Array.from(datePicker.shadowRoot!.querySelectorAll('terra-input'))

        const activeLabel = getDateBtn().querySelector('span')?.textContent?.trim()
        expect(activeLabel).to.not.equal('Date Range')
        expect(activeLabel).to.include('2024')
        expect(getDateBtn().classList.contains('active')).to.be.true
        expect(getClearBtn()).to.exist
        expect(datePicker.startDate).to.equal('2024-01-01')
        expect(datePicker.endDate).to.equal('2024-01-03')
        expect(getDateInputs().length).to.be.greaterThan(0)
        for (const input of getDateInputs()) {
            expect(input.value).to.not.equal('')
        }

        purgeSpy.resetHistory()
        getClearBtn()!.click()
        await el.updateComplete
        await datePicker.updateComplete

        expect(el.searchParams.startDate).to.equal('')
        expect(el.searchParams.endDate).to.equal('')
        expect(getDateBtn().querySelector('span')?.textContent?.trim()).to.equal(
            'Date Range'
        )
        expect(getDateBtn().classList.contains('active')).to.be.false
        expect(getClearBtn()).to.not.exist
        expect(datePicker.startDate).to.equal('')
        expect(datePicker.endDate).to.equal('')
        for (const input of getDateInputs()) {
            expect(input.value).to.equal('')
        }
        expect(purgeSpy.calledOnce).to.be.true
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
