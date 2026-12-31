import { expect, fixture, html } from '@open-wc/testing'
import { LatLng } from '../../map/models/LatLng.js'
import { MapEventType } from '../../map/type.js'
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

    for (const shape of [
        {
            type: MapEventType.POLYGON,
            latLngs: [new LatLng(1, 1), new LatLng(2, 2), new LatLng(2, 1)],
        },
        { type: MapEventType.CIRCLE, center: new LatLng(1, 1), radius: 100 },
    ]) {
        it(`forwards one draw and one clear for a ${shape.type}`, async () => {
            const picker = await fixture<
                HTMLElementTagNameMap['terra-spatial-picker']
            >(
                html`<terra-spatial-picker inline show-polygon-selection></terra-spatial-picker>`
            )
            const changes: unknown[] = []
            picker.addEventListener('terra-map-change', event =>
                changes.push(event.detail)
            )
            const draw = { cause: 'draw', ...shape }

            picker.map.dispatchEvent(
                new CustomEvent('terra-map-change', {
                    detail: draw,
                    bubbles: true,
                    composed: true,
                })
            )
            picker.clear()
            picker.clear()

            expect(changes).to.deep.equal([draw, { cause: 'clear' }])
        })

        it(`keeps a ${shape.type} when the empty input is focused and left`, async () => {
            const picker = await fixture<
                HTMLElementTagNameMap['terra-spatial-picker']
            >(
                html`<terra-spatial-picker inline show-polygon-selection></terra-spatial-picker>`
            )
            const changes: unknown[] = []
            picker.addEventListener('terra-map-change', event =>
                changes.push(event.detail)
            )
            const draw = { cause: 'draw', ...shape }

            picker.map.dispatchEvent(
                new CustomEvent('terra-map-change', {
                    detail: draw,
                    bubbles: true,
                    composed: true,
                })
            )

            // The input holds no text for these shapes, so this is a user clicking
            // into an empty box and clicking away again without typing.
            const input = picker.shadowRoot!.querySelector('terra-input')!
            input.focus()
            input.blur()
            await picker.updateComplete

            expect(changes).to.deep.equal([draw])
        })
    }

    it('renders the input map icon by default and hides it when hide-input-icon is set', async () => {
        const defaultPicker = await fixture<
            HTMLElementTagNameMap['terra-spatial-picker']
        >(html`<terra-spatial-picker inline></terra-spatial-picker>`)

        expect(defaultPicker.shadowRoot?.querySelector('.spatial-picker__input_icon'))
            .to.exist

        const hiddenIconPicker = await fixture<
            HTMLElementTagNameMap['terra-spatial-picker']
        >(html`<terra-spatial-picker inline hide-input-icon></terra-spatial-picker>`)

        expect(
            hiddenIconPicker.shadowRoot?.querySelector('.spatial-picker__input_icon')
        ).to.not.exist
    })
})
