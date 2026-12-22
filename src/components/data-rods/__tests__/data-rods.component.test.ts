import { expect, fixture, html } from '@open-wc/testing'
import sinon from 'sinon'
import '../data-rods.js'

type TestDataRodsElement = HTMLElement & {
    updateComplete: Promise<unknown>
}

describe('<terra-data-rods>', () => {
    beforeEach(() => {
        // Both the combobox and the selected variable task query the catalog.
        sinon.stub(globalThis, 'fetch').callsFake(async () =>
            Response.json({
                response: { numFound: 0, docs: [] },
                facet_counts: { facet_fields: {} },
            })
        )
    })

    afterEach(() => {
        sinon.restore()
    })

    it('clears stored coordinates and prevents reusing them on variable change', async () => {
        const el = await fixture<
            TestDataRodsElement & {
                location?: string
                variableEntryId?: string
            }
        >(html`<terra-data-rods location="10,20"></terra-data-rods>`)

        const picker = el.shadowRoot?.querySelector(
            'terra-spatial-picker'
        ) as HTMLElement & { clear(): void; updateComplete: Promise<unknown> }
        const series = el.shadowRoot?.querySelector(
            'terra-time-series'
        ) as HTMLElement & { location?: string }
        const variable = el.shadowRoot?.querySelector('terra-variable-combobox')

        expect(series.location).to.equal('10.0000,20.0000')
        picker.clear()
        await picker.updateComplete
        await el.updateComplete

        expect(el.location).to.be.undefined
        expect(series.location).to.be.undefined

        el.variableEntryId = 'example-old'
        variable?.dispatchEvent(
            new CustomEvent('terra-combobox-change', {
                detail: { entryId: 'example-new' },
                bubbles: true,
                composed: true,
            })
        )
        await el.updateComplete

        expect(el.variableEntryId).to.equal('example-new')
        expect(series.location).to.be.undefined
        expect(el.shadowRoot?.textContent).to.include(
            'Enter a point to generate a plot.'
        )
    })

    it('disables the date slider immediately on user range change', async () => {
        const el = await fixture<TestDataRodsElement>(
            html`<terra-data-rods></terra-data-rods>`
        )

        const slider = el.shadowRoot?.querySelector(
            'terra-date-range-slider'
        ) as HTMLElement & { disabled: boolean }

        expect(slider.disabled).to.equal(false)

        slider.dispatchEvent(
            new CustomEvent('terra-date-range-change', {
                detail: {
                    startDate: '2016-01-01',
                    endDate: '2016-08-01',
                },
                bubbles: true,
                composed: true,
            })
        )

        await el.updateComplete

        expect(slider.disabled).to.equal(true)
    })

    it('re-enables the date slider when time-series loading completes', async () => {
        const el = await fixture<TestDataRodsElement>(
            html`<terra-data-rods></terra-data-rods>`
        )

        const slider = el.shadowRoot?.querySelector(
            'terra-date-range-slider'
        ) as HTMLElement & { disabled: boolean }
        const timeSeries = el.shadowRoot?.querySelector('terra-time-series')

        slider.dispatchEvent(
            new CustomEvent('terra-date-range-change', {
                detail: {
                    startDate: '2016-01-01',
                    endDate: '2016-08-01',
                },
                bubbles: true,
                composed: true,
            })
        )

        await el.updateComplete
        expect(slider.disabled).to.equal(true)

        timeSeries?.dispatchEvent(
            new CustomEvent('terra-time-series-loading-change', {
                detail: { loading: false },
                bubbles: true,
                composed: true,
            })
        )

        await el.updateComplete

        expect(slider.disabled).to.equal(false)
    })

    it('shows chunk progress while the slider is disabled for chunked requests', async () => {
        const el = await fixture<TestDataRodsElement>(
            html`<terra-data-rods></terra-data-rods>`
        )

        const timeSeries = el.shadowRoot?.querySelector('terra-time-series')

        timeSeries?.dispatchEvent(
            new CustomEvent('terra-time-series-loading-change', {
                detail: { loading: true },
                bubbles: true,
                composed: true,
            })
        )
        timeSeries?.dispatchEvent(
            new CustomEvent('terra-time-series-chunk-progress-change', {
                detail: { currentChunk: 2, totalChunks: 4 },
                bubbles: true,
                composed: true,
            })
        )

        await el.updateComplete

        expect(el.shadowRoot?.textContent).to.include('Loading chunk 2 of 4')

        timeSeries?.dispatchEvent(
            new CustomEvent('terra-time-series-loading-change', {
                detail: { loading: false },
                bubbles: true,
                composed: true,
            })
        )

        await el.updateComplete

        expect(el.shadowRoot?.textContent).to.not.include('Loading chunk 2 of 4')
    })
})
