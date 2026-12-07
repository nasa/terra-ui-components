import { expect, fixture, html, waitUntil } from '@open-wc/testing'
import sinon from 'sinon'
import { runFormControlBaseTests } from '../../../internal/test/form-control-base-tests.js'
import '../select.js'
import '../../option/option.js'
import type TerraSelect from '../select.component.js'

describe('<terra-select>', () => {
    runFormControlBaseTests('terra-select')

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

            const displayInput = el.shadowRoot?.querySelector<HTMLInputElement>(
                '[part="display-input"]'
            )
            await waitUntil(() => displayInput?.value === 'Engineer')
            expect(displayInput?.value).to.equal('Engineer')
        })
    })

    describe('Lifecycle and Event Cleanup', () => {
        it('removes document listeners when disconnected while open', async () => {
            const addSpy = sinon.spy(document, 'addEventListener')
            const removeSpy = sinon.spy(document, 'removeEventListener')
            const el = await fixture<TerraSelect>(html`
                <terra-select label="Profession">
                    <terra-option value="astronaut">Astronaut</terra-option>
                    <terra-option value="engineer">Engineer</terra-option>
                </terra-select>
            `)

            addSpy.resetHistory()
            await el.show()

            const focusInHandler = addSpy
                .getCalls()
                .find(call => call.args[0] === 'focusin')?.args[1]
            const keyDownHandler = addSpy
                .getCalls()
                .find(call => call.args[0] === 'keydown')?.args[1]
            const mouseDownHandler = addSpy
                .getCalls()
                .find(call => call.args[0] === 'mousedown')?.args[1]

            expect(focusInHandler).to.be.a('function')
            expect(keyDownHandler).to.be.a('function')
            expect(mouseDownHandler).to.be.a('function')

            removeSpy.resetHistory()
            el.remove()

            expect(removeSpy.calledWith('focusin', focusInHandler)).to.be.true
            expect(removeSpy.calledWith('keydown', keyDownHandler)).to.be.true
            expect(removeSpy.calledWith('mousedown', mouseDownHandler)).to.be.true
        })

        it('removes shadow root focusin listener when disconnected from a shadow root while open', async () => {
            const host = await fixture<HTMLDivElement>(html`<div></div>`)
            const shadow = host.attachShadow({ mode: 'open' })
            const addSpy = sinon.spy(shadow, 'addEventListener')
            const removeSpy = sinon.spy(shadow, 'removeEventListener')

            const el = document.createElement('terra-select') as TerraSelect
            el.label = 'Profession'
            const opt = document.createElement('terra-option')
            opt.setAttribute('value', 'astronaut')
            opt.textContent = 'Astronaut'
            el.appendChild(opt)
            shadow.appendChild(el)

            await el.updateComplete
            addSpy.resetHistory()
            await el.show()

            const focusInHandler = addSpy
                .getCalls()
                .find(call => call.args[0] === 'focusin')?.args[1]
            expect(focusInHandler).to.be.a('function')

            removeSpy.resetHistory()
            el.remove()

            expect(removeSpy.calledWith('focusin', focusInHandler)).to.be.true
        })
    })
})
