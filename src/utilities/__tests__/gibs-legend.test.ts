import { expect } from '@open-wc/testing'
import { extractGibsLegendData } from '../gibs-legend.js'

describe('gibs-legend utilities', () => {
    it('extracts GIBS bin values and decodes entities in-memory via extractGibsLegendData', () => {
        const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg">
            <g id="tooltip_0"><!-- &lt; 200.00 K --></g>
            <g id="tooltip_1"><!-- 200.00 - 200.56 K --></g>
            <g id="tooltip_2"><text>200.56 - 201.12 K</text></g>
            <g id="tooltip_3"><!-- &#8805; 350.0 ppbv --></g>
        </svg>`
        const { bins } = extractGibsLegendData(rawSvg)
        expect(bins).to.deep.equal([
            '< 200.00 K',
            '200.00 - 200.56 K',
            '200.56 - 201.12 K',
            '≥ 350.0 ppbv',
        ])
    })

    it('extracts GIBS legend ramp bounds and bins via extractGibsLegendData', () => {
        const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 302.4 68.4">
            <image transform="scale(1 -1) translate(0 -13.68)" x="23.04" y="-23.76" width="257.04" height="13.68" />
            <g id="tooltip_0"><!-- 0.0 ppbv --></g>
            <g id="tooltip_1"><!-- &#8805; 350.0 ppbv --></g>
        </svg>`
        const data = extractGibsLegendData(rawSvg)
        expect(data.bins).to.deep.equal(['0.0 ppbv', '≥ 350.0 ppbv'])
        expect(data.rampStartPct).to.be.closeTo(23.04 / 302.4, 0.0001)
        expect(data.rampEndPct).to.be.closeTo(280.08 / 302.4, 0.0001)
        expect(data.rampTopPct).to.be.closeTo(23.76 / 68.4, 0.0001)
        expect(data.rampBottomPct).to.be.closeTo(37.44 / 68.4, 0.0001)
    })

    it('extracts multi-axis GIBS legend ramps, titles, and bins via extractGibsLegendData', () => {
        const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200">
            <g id="axes_1">
                <image transform="scale(1 -1) translate(0 -20)" x="30" y="-30" width="240" height="20" />
                <rect onmouseover="ShowTooltip(0)" />
                <rect onmouseover="ShowTooltip(1)" />
            </g>
            <g id="axes_2">
                <image transform="scale(1 -1) translate(0 -120)" x="30" y="-30" width="240" height="20" />
                <rect onmouseover="ShowTooltip(2)" />
                <rect onmouseover="ShowTooltip(3)" />
            </g>
            <g id="text_1"><g transform="translate(100 10)"><!-- Rain Rate --></g></g>
            <g id="text_2"><g transform="translate(100 110)"><!-- Snow Rate --></g></g>
            <g id="tooltip_0"><!-- 0.1 mm/hr --></g>
            <g id="tooltip_1"><!-- 5.0 mm/hr --></g>
            <g id="tooltip_2"><!-- 0.05 mm/hr --></g>
            <g id="tooltip_3"><!-- 2.5 mm/hr --></g>
        </svg>`
        const data = extractGibsLegendData(rawSvg)
        expect(data.ramps).to.have.lengthOf(2)
        expect(data.ramps[0].title).to.equal('Rain Rate')
        expect(data.ramps[0].bins).to.deep.equal(['0.1 mm/hr', '5.0 mm/hr'])
        expect(data.ramps[0].rampStartPct).to.equal(0.1)
        expect(data.ramps[0].rampEndPct).to.equal(0.9)

        expect(data.ramps[1].title).to.equal('Snow Rate')
        expect(data.ramps[1].bins).to.deep.equal(['0.05 mm/hr', '2.5 mm/hr'])
        expect(data.ramps[1].rampStartPct).to.equal(0.1)
        expect(data.ramps[1].rampEndPct).to.equal(0.9)
    })
})
