import { expect } from '@open-wc/testing'
import sinon from 'sinon'
import { isPlotlyLoaded, PlotService } from '../plot.service.js'
import type { PlotTrace } from '../plot.types.js'

function makeContainer(): HTMLDivElement {
    const container = document.createElement('div')
    container.style.width = '600px'
    container.style.height = '400px'
    document.body.appendChild(container)
    return container
}

function makeTrace(overrides: Partial<PlotTrace> = {}): PlotTrace {
    return {
        type: 'scatter',
        mode: 'lines',
        x: [1, 2, 3],
        y: [10, 20, 30],
        ...overrides,
    }
}

describe('plot.service', () => {
    let container: HTMLDivElement | null = null
    let service: PlotService | null = null

    afterEach(() => {
        service?.destroy()
        service = null
        container?.remove()
        container = null
        sinon.restore()
    })

    describe('lifecycle & lazy loading', () => {
        it('does not load Plotly on import or instantiation, and loads it on first render()', async () => {
            expect(isPlotlyLoaded()).to.be.false

            container = makeContainer()
            service = new PlotService(container)

            expect(isPlotlyLoaded()).to.be.false

            await service.render([makeTrace()])

            expect(isPlotlyLoaded()).to.be.true
        })

        it('renders traces into the container and fires onReady once with traceCount', async () => {
            const onReady = sinon.spy()
            container = makeContainer()
            service = new PlotService(container, { onReady })

            await service.render([makeTrace()])

            expect(container.querySelector('.plot-container')).to.not.be.null
            expect(onReady.calledOnce).to.be.true
            expect(onReady.firstCall.args[0]).to.deep.equal({ traceCount: 1 })
        })

        it('updates traces in place via update() without firing onReady again', async () => {
            const onReady = sinon.spy()
            container = makeContainer()
            service = new PlotService(container, { onReady })

            await service.render([makeTrace({ name: 'First' })])
            await service.update([
                makeTrace({ name: 'First' }),
                makeTrace({ name: 'Second', y: [5, 15, 25] }),
            ])

            expect(onReady.calledOnce).to.be.true
            expect(
                (container as unknown as { data?: PlotTrace[] }).data
            ).to.have.lengthOf(2)
        })

        it('purges Plotly on destroy() and handles destroy() called mid-render or twice safely', async () => {
            container = makeContainer()
            service = new PlotService(container)

            await service.render([makeTrace()])
            service.destroy()

            expect(container.querySelector('.plot-container')).to.be.null
            expect(() => service?.destroy()).to.not.throw()

            const onReady = sinon.spy()
            const midRenderContainer = makeContainer()
            const midRenderService = new PlotService(midRenderContainer, { onReady })

            const pending = midRenderService.render([makeTrace()])
            midRenderService.destroy()
            await pending

            expect(onReady.called).to.be.false
            expect(midRenderContainer.querySelector('.plot-container')).to.be.null
            midRenderContainer.remove()
        })
    })

    // describe('events', () => {})
    // describe('imperative trace & view methods', () => {})
    // describe('export operations', () => {})
})
