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
    describe('imperative trace & view methods', () => {
        it('adds, inspects, removes, and clears traces imperatively', async () => {
            container = makeContainer()
            service = new PlotService(container)
            await service.render([makeTrace({ name: 'T0' })])

            await service.addTrace(makeTrace({ name: 'T1', y: [1, 2, 3] }))
            await service.addTraces([
                makeTrace({ name: 'T2', y: [4, 5, 6] }),
                makeTrace({ name: 'T3', y: [7, 8, 9] }),
            ])

            expect(service.getTraces()).to.have.lengthOf(4)
            expect(service.getTrace(1)?.name).to.equal('T1')
            expect(service.getTrace(99)).to.be.undefined

            await service.removeTrace(1)
            expect(service.getTraces().map(t => t.name)).to.deep.equal([
                'T0',
                'T2',
                'T3',
            ])

            await service.clearTraces()
            expect(service.getTraces()).to.have.lengthOf(0)
        })

        it('updates trace visibility, restyles properties, and extends trace data', async () => {
            container = makeContainer()
            service = new PlotService(container)
            await service.render([makeTrace({ name: 'Stream' })])

            await service.setTraceVisibility(0, 'legendonly')
            expect(service.getTrace(0)?.visible).to.equal('legendonly')

            await service.restyle({ name: 'Renamed' }, 0)
            expect(service.getTrace(0)?.name).to.equal('Renamed')

            await service.extendTraces({ x: [[4, 5]], y: [[40, 50]] }, [0], 4)
            expect(service.getTrace(0)?.x).to.deep.equal([2, 3, 4, 5])
            expect(service.getTrace(0)?.y).to.deep.equal([20, 30, 40, 50])
        })

        it('sets and reads axis ranges and supports zoomIn, zoomOut, resetView, and fitToData', async () => {
            container = makeContainer()
            service = new PlotService(container)
            await service.render([makeTrace()])

            await service.setAxisRange('x', [0, 10])
            await service.setAxisRange('y', [0, 100])
            expect(service.getAxisRange('x')).to.deep.equal([0, 10])
            expect(service.getAxisRange('y')).to.deep.equal([0, 100])

            await service.zoomIn(0.5)
            expect(service.getAxisRange('x')).to.deep.equal([2.5, 7.5])
            expect(service.getAxisRange('y')).to.deep.equal([25, 75])

            await service.zoomOut(2)
            expect(service.getAxisRange('x')).to.deep.equal([0, 10])
            expect(service.getAxisRange('y')).to.deep.equal([0, 100])

            await service.resetView()
            const resetX = service.getAxisRange('x')
            expect(resetX).to.not.be.null
            expect(resetX![0]).to.be.at.most(1)
            expect(resetX![1]).to.be.at.least(3)

            await service.setAxisRange('x', [1.5, 2.5])
            await service.fitToData()
            const fitX = service.getAxisRange('x')
            expect(fitX![0]).to.be.at.most(1)
            expect(fitX![1]).to.be.at.least(3)
        })

        it('preserves midpoint without timezone drift when zooming naive date-axis ranges', async () => {
            const parseUtcMs = (value: string | number | Date) => {
                if (typeof value !== 'string') {
                    return Number(value)
                }

                const normalized = value.includes(' ')
                    ? `${value.replace(' ', 'T')}Z`
                    : `${value}Z`.replace(/ZZ$/, 'Z')
                return Date.parse(normalized)
            }

            container = makeContainer()
            service = new PlotService(container)
            await service.render([
                makeTrace({
                    x: ['2024-01-01 00:00:00', '2024-01-11 00:00:00'],
                    y: [1, 2],
                }),
            ])
            await service.setAxisRange('x', [
                '2024-01-01 00:00:00',
                '2024-01-11 00:00:00',
            ])

            const initialRange = service.getAxisRange('x')!
            const initialStart = parseUtcMs(initialRange[0])
            const initialEnd = parseUtcMs(initialRange[1])
            const initialMid = (initialStart + initialEnd) / 2
            const initialSpan = initialEnd - initialStart

            await service.zoomIn(0.5)
            const zoomedInRange = service.getAxisRange('x')!
            const zoomedInStart = parseUtcMs(zoomedInRange[0])
            const zoomedInEnd = parseUtcMs(zoomedInRange[1])
            const zoomedInMid = (zoomedInStart + zoomedInEnd) / 2
            const zoomedInSpan = zoomedInEnd - zoomedInStart

            expect(Math.abs(zoomedInMid - initialMid)).to.be.lessThan(1000)
            expect(Math.abs(zoomedInSpan - initialSpan * 0.5)).to.be.lessThan(1000)

            await service.zoomOut(2)
            const zoomedOutRange = service.getAxisRange('x')!
            const zoomedOutStart = parseUtcMs(zoomedOutRange[0])
            const zoomedOutEnd = parseUtcMs(zoomedOutRange[1])
            const zoomedOutMid = (zoomedOutStart + zoomedOutEnd) / 2
            const zoomedOutSpan = zoomedOutEnd - zoomedOutStart

            expect(Math.abs(zoomedOutMid - initialMid)).to.be.lessThan(1000)
            expect(Math.abs(zoomedOutSpan - initialSpan)).to.be.lessThan(1000)
        })

        it('applies partial layout updates via relayout() and resizes via refresh()', async () => {
            container = makeContainer()
            service = new PlotService(container)
            await service.render([makeTrace()])

            await service.relayout({ 'title.text': 'Updated Title' })
            const layout = (
                container as unknown as {
                    layout?: { title?: { text?: string } }
                }
            ).layout
            expect(layout?.title?.text).to.equal('Updated Title')

            expect(() => service?.refresh()).to.not.throw()
        })

        it('re-syncs modebar aria-pressed states after relayout()', async () => {
            container = makeContainer()
            service = new PlotService(container)
            await service.render(
                [makeTrace()],
                { dragmode: 'zoom' },
                { displayModeBar: true }
            )

            const panBtn = container.querySelector<HTMLButtonElement>(
                '.modebar-btn[data-val="pan"]'
            )
            const zoomBtn = container.querySelector<HTMLButtonElement>(
                '.modebar-btn[data-val="zoom"]'
            )

            expect(zoomBtn?.getAttribute('aria-pressed')).to.equal('true')
            expect(panBtn?.getAttribute('aria-pressed')).to.equal('false')

            await service.relayout({ dragmode: 'pan' })

            expect(panBtn?.getAttribute('aria-pressed')).to.equal('true')
            expect(zoomBtn?.getAttribute('aria-pressed')).to.equal('false')
        })

        it('handles imperative calls safely before render() or after destroy()', async () => {
            container = makeContainer()
            service = new PlotService(container)

            expect(service.getTraces()).to.deep.equal([])
            expect(service.getTrace(0)).to.be.undefined
            expect(service.getAxisRange('x')).to.be.null
            expect(() => service?.refresh()).to.not.throw()
            await service.addTrace(makeTrace())
            await service.removeTrace(0)
            await service.clearTraces()
            await service.setAxisRange('x', [0, 10])
            await service.zoomIn()
            await service.resetView()

            await service.render([makeTrace()])
            service.destroy()

            expect(service.getTraces()).to.deep.equal([])
            expect(service.getAxisRange('x')).to.be.null
            await service.addTrace(makeTrace())
            await service.restyle({ name: 'Noop' }, 0)
            await service.relayout({ 'title.text': 'Noop' })
            expect(() => service?.refresh()).to.not.throw()
        })
    })
    describe('export operations', () => {
        it('exports the rendered plot as a data URL via toImage()', async () => {
            container = makeContainer()
            service = new PlotService(container)
            await service.render([makeTrace()])

            const pngUrl = await service.toImage()
            expect(pngUrl).to.match(/^data:image\/png;base64,/)

            const svgUrl = await service.toImage({
                format: 'svg',
                width: 400,
                height: 300,
            })
            expect(svgUrl).to.match(/^data:image\/svg\+xml/)
        })

        it('triggers image download via downloadImage() with defaults and custom options', async () => {
            const clickStub = sinon.stub(HTMLAnchorElement.prototype, 'click')
            container = makeContainer()
            service = new PlotService(container)
            await service.render([makeTrace()])

            await service.downloadImage()
            await service.downloadImage({
                format: 'png',
                filename: 'custom-chart',
                width: 800,
                height: 600,
                scale: 2,
            })

            expect(clickStub.callCount).to.equal(2)
        })

        it('serializes visible traces via toCsv() with RFC 4180 escaping and ignores hidden traces', async () => {
            container = makeContainer()
            service = new PlotService(container)
            await service.render([
                makeTrace({ name: 'Temp, "Surface"', x: [1, 2], y: [10, 20] }),
                makeTrace({ name: 'Hidden', visible: false, x: [1, 2], y: [30, 40] }),
                makeTrace({
                    name: 'LegendHidden',
                    visible: 'legendonly',
                    x: [1, 2],
                    y: [50, 60],
                }),
                makeTrace({ name: 'Humidity', x: [1, 2], y: [65, 70] }),
            ])

            expect(service.toCsv()).to.equal(
                'x,"Temp, ""Surface""",Humidity\n1,10,65\n2,20,70'
            )

            await service.update([
                makeTrace({ name: 'A', x: [1, 2], y: [10, 20] }),
                makeTrace({ name: 'B', x: [10, 20], y: [30, 40] }),
            ])

            expect(service.toCsv()).to.equal(
                'A (x),A (y),B (x),B (y)\n1,10,10,30\n2,20,20,40'
            )
        })

        it('downloads CSV via downloadCsv() and handles export calls safely when uninitialized', async () => {
            container = makeContainer()
            service = new PlotService(container)

            expect(await service.toImage()).to.equal('')
            expect(service.toCsv()).to.equal('')
            await service.downloadImage()
            service.downloadCsv()

            await service.render([makeTrace({ name: 'Series', x: [1], y: [42] })])

            const createUrlStub = sinon
                .stub(URL, 'createObjectURL')
                .returns('blob:terra-csv')
            const revokeUrlStub = sinon.stub(URL, 'revokeObjectURL')
            const clickStub = sinon.stub(HTMLAnchorElement.prototype, 'click')

            service.downloadCsv('observations')

            expect(createUrlStub.calledOnce).to.be.true
            expect(clickStub.calledOnce).to.be.true
            expect(revokeUrlStub.calledOnceWithExactly('blob:terra-csv')).to.be.true
        })
    })
})
