import { expect, fixture, html } from '@open-wc/testing'
import '../radio.js'

function recordEvents(el: HTMLElement) {
    const events: string[] = []
    for (const name of ['terra-change', 'terra-input']) {
        el.addEventListener(name, () => events.push(name))
    }
    return events
}

function clickInput(el: any) {
    el.shadowRoot.querySelector('input').click()
    return el.updateComplete
}

describe('<terra-radio>', () => {
    describe('Events', () => {
        it('should emit terra-change once when clicked', async () => {
            const el: any = await fixture(
                html`<terra-radio value="a">A</terra-radio>`
            )
            const events = recordEvents(el)

            await clickInput(el)

            expect(el.checked).to.be.true
            expect(events.filter(name => name === 'terra-change')).to.have.length(1)
            expect(events.filter(name => name === 'terra-input')).to.have.length(1)
        })

        it('should not emit terra-change when an already checked radio is clicked', async () => {
            const el: any = await fixture(
                html`<terra-radio value="a" checked>A</terra-radio>`
            )
            const events = recordEvents(el)

            await clickInput(el)

            expect(el.checked).to.be.true
            expect(events).to.deep.equal([])
        })

        it('should not change or emit when disabled', async () => {
            const el: any = await fixture(
                html`<terra-radio value="a" disabled>A</terra-radio>`
            )
            const events = recordEvents(el)

            await clickInput(el)

            expect(el.checked).to.be.false
            expect(events).to.deep.equal([])
        })
    })
})
