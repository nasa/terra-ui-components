import { expect, fixture, html } from '@open-wc/testing'
import '../toast.js'

function closeButtonCount(el: any) {
    const alert = el.shadowRoot.querySelector('terra-alert')
    return alert.updateComplete.then(
        () => alert.shadowRoot.querySelectorAll('.alert__close-button').length
    )
}

describe('<terra-toast>', () => {
    describe('closable', () => {
        it('should render a close button by default', async () => {
            const el: any = await fixture(html`<terra-toast>Saved</terra-toast>`)

            expect(await closeButtonCount(el)).to.equal(1)
        })

        it('should not render a close button when closable is false', async () => {
            const el: any = await fixture(
                html`<terra-toast .closable=${false}>Saved</terra-toast>`
            )

            expect(await closeButtonCount(el)).to.equal(0)
        })

        it('should remove the close button when closable changes to false', async () => {
            const el: any = await fixture(html`<terra-toast>Saved</terra-toast>`)

            el.closable = false
            await el.updateComplete

            expect(await closeButtonCount(el)).to.equal(0)
        })
    })
})
