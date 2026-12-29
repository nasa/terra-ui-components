import { expect, fixture, html } from '@open-wc/testing'
import { oneEvent } from '@open-wc/testing-helpers'
import '../toast.js'

const TOAST_EVENTS = [
    'terra-show',
    'terra-after-show',
    'terra-hide',
    'terra-after-hide',
]

function countEvents(el: HTMLElement) {
    const counts: Record<string, number> = {}
    for (const name of TOAST_EVENTS) {
        counts[name] = 0
        el.addEventListener(name, () => counts[name]++)
    }
    return counts
}

describe('<terra-toast>', () => {
    describe('Events', () => {
        it('should emit each show and hide event once', async () => {
            const el: any = await fixture(html`<terra-toast>Saved</terra-toast>`)
            const counts = countEvents(el)

            const afterShow = oneEvent(el, 'terra-after-show')
            await el.show()
            await afterShow
            const afterHide = oneEvent(el, 'terra-after-hide')
            await el.hide()
            await afterHide

            expect(counts).to.deep.equal({
                'terra-show': 1,
                'terra-after-show': 1,
                'terra-hide': 1,
                'terra-after-hide': 1,
            })
        })

        it('should resolve toast() and leave the DOM once hidden', async () => {
            const el: any = await fixture(html`<terra-toast>Saved</terra-toast>`)

            const afterShow = oneEvent(el, 'terra-after-show')
            const done = el.toast()
            await afterShow
            await el.hide()
            await done

            expect(el.isConnected).to.be.false
        })
    })
})
