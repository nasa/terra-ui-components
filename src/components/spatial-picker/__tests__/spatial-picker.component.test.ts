import { expect, fixture, html } from '@open-wc/testing'
import '../spatial-picker.js'

describe('<terra-spatial-picker>', () => {
    it('emits one clear event even when the map also reports the clear', async () => {
        const picker = await fixture<HTMLElementTagNameMap['terra-spatial-picker']>(
            html`<terra-spatial-picker inline initial-value="10,20"></terra-spatial-picker>`
        )
        const changes: unknown[] = []
        picker.addEventListener('terra-map-change', event =>
            changes.push(event.detail)
        )

        picker.clear()
        picker.shadowRoot!.querySelector('terra-map')!.dispatchEvent(
            new CustomEvent('terra-map-change', {
                detail: { cause: 'clear' },
                bubbles: true,
                composed: true,
            })
        )

        expect(changes).to.deep.equal([{ cause: 'clear' }])
    })
})
