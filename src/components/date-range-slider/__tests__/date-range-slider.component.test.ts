import '../date-range-slider.js'
import { expect, fixture, html } from '@open-wc/testing'
import type TerraDateRangeSlider from '../date-range-slider.component.js'

function sliderTarget(el: TerraDateRangeSlider) {
    return el.shadowRoot!.querySelector('[part~="slider"]') as HTMLElement
}

describe('<terra-date-range-slider>', () => {
    it('renders disabled when the disabled attribute is set initially', async () => {
        const el = await fixture<TerraDateRangeSlider>(html`
            <terra-date-range-slider
                min-date="2024-01-01"
                max-date="2024-12-31"
                disabled
            ></terra-date-range-slider>
        `)

        expect(sliderTarget(el).hasAttribute('disabled')).to.be.true
    })

    it('stays disabled when the dates change in the same update as disabled', async () => {
        const el = await fixture<TerraDateRangeSlider>(html`
            <terra-date-range-slider
                min-date="2024-01-01"
                max-date="2024-12-31"
            ></terra-date-range-slider>
        `)

        // Mirrors Data Rods: lock the slider and apply the new range together.
        el.disabled = true
        el.startDate = '2024-03-01'
        el.endDate = '2024-06-30'
        await el.updateComplete

        expect(sliderTarget(el).hasAttribute('disabled')).to.be.true
    })

    it('stays disabled when the dates change while disabled', async () => {
        const el = await fixture<TerraDateRangeSlider>(html`
            <terra-date-range-slider
                min-date="2024-01-01"
                max-date="2024-12-31"
            ></terra-date-range-slider>
        `)

        el.disabled = true
        await el.updateComplete

        el.minDate = '2023-01-01'
        await el.updateComplete

        expect(sliderTarget(el).hasAttribute('disabled')).to.be.true
    })

    it('is enabled again after disabled is removed', async () => {
        const el = await fixture<TerraDateRangeSlider>(html`
            <terra-date-range-slider
                min-date="2024-01-01"
                max-date="2024-12-31"
                disabled
            ></terra-date-range-slider>
        `)

        el.disabled = false
        await el.updateComplete

        expect(sliderTarget(el).hasAttribute('disabled')).to.be.false
    })
})
