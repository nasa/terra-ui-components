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

function emitPlotlyEvent(
    container: HTMLElement,
    eventName: string,
    payload?: unknown
): void {
    ;(
        container as unknown as {
            emit?: (name: string, data?: unknown) => void
        }
    ).emit?.(eventName, payload)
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

    describe('events', () => {
        it('forwards normalized viewport relayouts and suppresses non-viewport relayouts', async () => {
            const onRelayout = sinon.spy()
            container = makeContainer()
            service = new PlotService(container, { onRelayout })

            await service.render([makeTrace()])

            emitPlotlyEvent(container, 'plotly_relayout', {
                width: 800,
                'title.text': 'Ignored',
            })
            expect(onRelayout.called).to.be.false

            emitPlotlyEvent(container, 'plotly_relayout', {
                'xaxis.range[0]': 0,
                'xaxis.range[1]': 10,
                'yaxis.autorange': true,
            })
            expect(onRelayout.calledOnce).to.be.true
            expect(onRelayout.firstCall.args[0]).to.deep.equal({
                xAxisMin: 0,
                xAxisMax: 10,
                yAutorange: true,
            })
        })

        it('normalizes plotly_click and plotly_hover point payloads into PlotPoint[]', async () => {
            const onClick = sinon.spy()
            const onHover = sinon.spy()
            container = makeContainer()
            service = new PlotService(container, { onClick, onHover })

            await service.render([makeTrace({ name: 'Temp' })])

            emitPlotlyEvent(container, 'plotly_click', {
                points: [
                    {
                        curveNumber: 0,
                        pointNumber: 1,
                        x: 2,
                        y: 20,
                        data: { name: 'Temp' },
                        text: 'Peak',
                        customdata: { id: 'p1' },
                    },
                ],
            })
            emitPlotlyEvent(container, 'plotly_hover', {
                points: [
                    {
                        curveNumber: 0,
                        pointNumber: 2,
                        pointIndex: 2,
                        x: 3,
                        y: 30,
                        data: { name: 'Temp' },
                    },
                ],
            })

            expect(onClick.calledOnce).to.be.true
            expect(onClick.firstCall.args[0]).to.deep.equal({
                points: [
                    {
                        curveNumber: 0,
                        pointNumber: 1,
                        pointIndex: 1,
                        x: 2,
                        y: 20,
                        traceName: 'Temp',
                        text: 'Peak',
                        customdata: { id: 'p1' },
                    },
                ],
            })
            expect(onHover.calledOnce).to.be.true
            expect(onHover.firstCall.args[0]).to.deep.equal({
                points: [
                    {
                        curveNumber: 0,
                        pointNumber: 2,
                        pointIndex: 2,
                        x: 3,
                        y: 30,
                        traceName: 'Temp',
                    },
                ],
            })
        })

        it('forwards plotly_selected with range/lassoPoints and handles undefined selection clear', async () => {
            const onSelect = sinon.spy()
            container = makeContainer()
            service = new PlotService(container, { onSelect })

            await service.render([makeTrace()])

            emitPlotlyEvent(container, 'plotly_selected', {
                points: [
                    {
                        curveNumber: 0,
                        pointNumber: 0,
                        pointIndex: 0,
                        x: 1,
                        y: 10,
                        data: {},
                    },
                ],
                range: { x: [0.5, 1.5], y: [5, 15] },
            })
            emitPlotlyEvent(container, 'plotly_selected', {
                points: [],
                lassoPoints: { x: [1, 2, 1], y: [10, 20, 10] },
            })
            emitPlotlyEvent(container, 'plotly_selected', undefined)

            expect(onSelect.callCount).to.equal(3)
            expect(onSelect.getCall(0).args[0]).to.deep.equal({
                points: [
                    {
                        curveNumber: 0,
                        pointNumber: 0,
                        pointIndex: 0,
                        x: 1,
                        y: 10,
                    },
                ],
                range: { x: [0.5, 1.5], y: [5, 15] },
            })
            expect(onSelect.getCall(1).args[0]).to.deep.equal({
                points: [],
                lassoPoints: { x: [1, 2, 1], y: [10, 20, 10] },
            })
            expect(onSelect.getCall(2).args[0]).to.deep.equal({ points: [] })
        })

        it('does not duplicate listeners across update() and detaches listeners on destroy()', async () => {
            const onClick = sinon.spy()
            container = makeContainer()
            service = new PlotService(container, { onClick })

            await service.render([makeTrace()])
            await service.update([makeTrace({ y: [15, 25, 35] })])

            const clickPayload = {
                points: [{ curveNumber: 0, pointNumber: 0, x: 1, y: 15 }],
            }
            emitPlotlyEvent(container, 'plotly_click', clickPayload)
            expect(onClick.calledOnce).to.be.true

            const emitter = container as unknown as {
                removeListener: (event: string, fn: unknown) => void
            }
            const originalRemove = emitter.removeListener
            const removeSpy = sinon.spy((event: string, fn: unknown) => {
                originalRemove.call(container, event, fn)
            })
            emitter.removeListener = removeSpy

            service.destroy()
            emitPlotlyEvent(container, 'plotly_click', clickPayload)

            expect(removeSpy.callCount).to.equal(4)
            expect(onClick.calledOnce).to.be.true
        })
    })
    // describe('imperative trace & view methods', () => {})
    // describe('export operations', () => {})
})
