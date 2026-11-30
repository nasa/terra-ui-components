import { expect, fixture, html } from '@open-wc/testing'
import sinon from 'sinon'
import '../select.js'
import '../../option/option.js'
import type TerraSelect from '../select.component.js'

describe('<terra-select>', () => {
    afterEach(() => {
        sinon.restore()
    })

    describe('Basic Rendering and Accessibility', () => {
        it('renders with default properties and is accessible', async () => {
            const el = await fixture<TerraSelect>(html`
                <terra-select label="Profession">
                    <terra-option value="astronaut">Astronaut</terra-option>
                    <terra-option value="engineer">Engineer</terra-option>
                </terra-select>
            `)

            expect(el.open).to.be.false
            expect(el.disabled).to.be.false
            expect(el.value).to.equal('')
            await expect(el).to.be.accessible()
        })

        it('updates display label when value is set', async () => {
            const el = await fixture<TerraSelect>(html`
                <terra-select label="Profession" value="engineer">
                    <terra-option value="astronaut">Astronaut</terra-option>
                    <terra-option value="engineer">Engineer</terra-option>
                </terra-select>
            `)

            await el.updateComplete
            expect(el.displayLabel).to.equal('Engineer')
        })
    })

    describe('Lifecycle and Event Cleanup', () => {
        it('removes document listeners when disconnected while open', async () => {
            const removeSpy = sinon.spy(document, 'removeEventListener')
            const el = await fixture<TerraSelect>(html`
                <terra-select label="Profession">
                    <terra-option value="astronaut">Astronaut</terra-option>
                    <terra-option value="engineer">Engineer</terra-option>
                </terra-select>
            `)

            await el.show()
            removeSpy.resetHistory()

            el.remove()

            expect(removeSpy.calledWith('focusin')).to.be.true
            expect(removeSpy.calledWith('keydown')).to.be.true
            expect(removeSpy.calledWith('mousedown')).to.be.true
        })

        it('removes shadow root focusin listener when disconnected from a shadow root while open', async () => {
            const host = await fixture<HTMLDivElement>(html`<div></div>`)
            const shadow = host.attachShadow({ mode: 'open' })
            const removeSpy = sinon.spy(shadow, 'removeEventListener')

            const el = document.createElement('terra-select') as TerraSelect
            el.label = 'Profession'
            const opt = document.createElement('terra-option')
            opt.setAttribute('value', 'astronaut')
            opt.textContent = 'Astronaut'
            el.appendChild(opt)
            shadow.appendChild(el)

            await el.updateComplete
            await el.show()
            removeSpy.resetHistory()

            el.remove()

            expect(removeSpy.calledWith('focusin')).to.be.true
        })
    })
})
