import { expect, fixture, html, oneEvent, waitUntil } from '@open-wc/testing'
import sinon from 'sinon'
import type TerraPlot from '../plot.component.js'
import { isPlotlyLoaded } from '../plot.service.js'
import type { PlotTrace } from '../plot.types.js'
import '../plot.js'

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
    base: HTMLElement,
    eventName: string,
    payload?: unknown
): void {
    ;(
        base as unknown as {
            emit?: (name: string, data?: unknown) => void
        }
    ).emit?.(eventName, payload)
}

async function waitForPlotReady(el: TerraPlot): Promise<void> {
    await waitUntil(
        () => Boolean(el.shadowRoot?.querySelector('.plot-container')),
        'Plot did not render in time'
    )
}

describe('<terra-plot>', () => {
    afterEach(() => {
        sinon.restore()
    })

    describe('rendering, parts, layout & accessibility', () => {
        it('mounts with part="base" and does not load Plotly when empty', async () => {
            const wasLoadedBefore = isPlotlyLoaded()
            const el = await fixture<TerraPlot>(html`<terra-plot></terra-plot>`)

            expect(el.base).to.exist
            expect(el.base.getAttribute('part')).to.equal('base')
            expect(isPlotlyLoaded()).to.equal(wasLoadedBefore)
        })

        it('renders a plot, adds semantic CSS parts, reflects fill, and is accessible', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    fill
                    show-legend
                    plot-title="Surface Temperature"
                    x-title="Day"
                    y-title="Temp (K)"
                    .data=${[makeTrace({ name: 'MERRA-2' })]}
                ></terra-plot>`
            )

            await waitForPlotReady(el)

            expect(el.hasAttribute('fill')).to.be.true
            for (const [selector, partName] of [
                ['.gtitle', 'plot-title'],
                ['.xtitle', 'x-title'],
                ['.ytitle', 'y-title'],
                ['.modebar', 'modebar'],
                ['.legend', 'legend'],
            ] as const) {
                const partEl = el.shadowRoot?.querySelector(selector)
                expect(partEl?.part.contains(partName)).to.be.true
            }
            await expect(el).to.be.accessible()
        })
    })

    describe('declarative attributes & converters', () => {
        it('parses JSON attributes, legacy plotTitle, tools, and webgl-threshold', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    plotTitle="Legacy Title"
                    show-legend
                    tools="pan, box-zoom"
                    webgl-threshold="3"
                    data='[{"x":[1,2,3],"y":[4,5,6]}]'
                    layout='{"hovermode":"x"}'
                    config='{"scrollZoom":true}'
                    colors='["#111111"]'
                ></terra-plot>`
            )

            await waitForPlotReady(el)

            const traces = el.getTraces()
            expect(traces).to.have.lengthOf(1)
            expect(traces[0].type).to.equal('scattergl')
            expect(traces[0].line?.color).to.equal('#111111')

            const base = el.base as unknown as {
                layout?: {
                    title?: { text?: string }
                    hovermode?: string
                    showlegend?: boolean
                }
                _context?: {
                    scrollZoom?: boolean
                    displayModeBar?: boolean
                    modeBarButtonsToRemove?: string[]
                }
            }
            expect(base.layout?.title?.text).to.equal('Legacy Title')
            expect(base.layout?.hovermode).to.equal('x')
            expect(base.layout?.showlegend).to.be.true
            expect(base._context?.scrollZoom).to.be.true
            expect(base._context?.displayModeBar).to.be.true
            expect(base._context?.modeBarButtonsToRemove).to.include('toImage')
        })

        it('supports tools="none" preset and recovers safely from malformed JSON attributes', async () => {
            const warnStub = sinon.stub(console, 'warn')
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    tools="none"
                    data="{bad-json"
                    layout="[]"
                    config="{oops"
                    colors='"not-array"'
                ></terra-plot>`
            )

            expect(warnStub.callCount).to.equal(4)
            expect(el.data).to.deep.equal([])
            expect(el.layout).to.be.undefined
            expect(el.config).to.be.undefined
            expect(el.tools).to.equal('none')
        })

        it('re-renders reactively when properties change after first render', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot .data=${[makeTrace({ name: 'A' })]}></terra-plot>`
            )
            await waitForPlotReady(el)

            el.data = [makeTrace({ name: 'A' }), makeTrace({ name: 'B' })]
            el.xTitle = 'Updated X'
            await el.updateComplete
            await waitUntil(() => el.getTraces().length === 2)

            expect(el.getTraces().map(t => t.name)).to.deep.equal(['A', 'B'])
        })
    })

    describe('slotted embedded JSON', () => {
        it('renders from slotted <script type="application/json"> and lets explicit props override', async () => {
            const el = await fixture<TerraPlot>(html`
                <terra-plot plot-title="Explicit Title" x-title="Explicit X">
                    <script type="application/json">
                        {
                            "data": [{ "type": "bar", "x": ["Jan", "Feb"], "y": [10, 20] }],
                            "layout": { "barmode": "group" },
                            "config": { "scrollZoom": true }
                        }
                    </script>
                </terra-plot>
            `)

            await waitForPlotReady(el)

            const traces = el.getTraces()
            expect(traces).to.have.lengthOf(1)
            expect(traces[0].type).to.equal('bar')

            const base = el.base as unknown as {
                layout?: {
                    barmode?: string
                    title?: { text?: string }
                    xaxis?: { title?: { text?: string } }
                }
            }
            expect(base.layout?.barmode).to.equal('group')
            expect(base.layout?.title?.text).to.equal('Explicit Title')
            expect(base.layout?.xaxis?.title?.text).to.equal('Explicit X')
        })

        it('warns without crashing when slotted JSON is malformed', async () => {
            const warnStub = sinon.stub(console, 'warn')
            const el = await fixture<TerraPlot>(html`
                <terra-plot>
                    <script type="application/json">
                        { not valid json }
                    </script>
                </terra-plot>
            `)

            await el.updateComplete
            expect(warnStub.calledOnce).to.be.true
            expect(el.getTraces()).to.deep.equal([])
        })
    })

    describe('events', () => {
        it('emits terra-plot-ready on initial render', async () => {
            const el = document.createElement('terra-plot') as TerraPlot
            el.data = [makeTrace(), makeTrace({ y: [5, 10, 15] })]

            const readyPromise = oneEvent(el, 'terra-plot-ready')
            document.body.appendChild(el)

            try {
                const event = await readyPromise
                expect(event.detail).to.deep.equal({ traceCount: 2 })
            } finally {
                el.remove()
            }
        })

        it('emits terra-plot-relayout, terra-plot-click, terra-plot-hover, and terra-plot-select', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot .data=${[makeTrace({ name: 'Precip' })]}></terra-plot>`
            )
            await waitForPlotReady(el)

            const relayoutSpy = sinon.spy()
            const clickSpy = sinon.spy()
            const hoverSpy = sinon.spy()
            const selectSpy = sinon.spy()

            el.addEventListener('terra-plot-relayout', relayoutSpy)
            el.addEventListener('terra-plot-click', clickSpy)
            el.addEventListener('terra-plot-hover', hoverSpy)
            el.addEventListener('terra-plot-select', selectSpy)

            emitPlotlyEvent(el.base, 'plotly_relayout', {
                'xaxis.range[0]': 0,
                'xaxis.range[1]': 5,
            })
            emitPlotlyEvent(el.base, 'plotly_click', {
                points: [{ curveNumber: 0, pointNumber: 1, x: 2, y: 20 }],
            })
            emitPlotlyEvent(el.base, 'plotly_hover', {
                points: [{ curveNumber: 0, pointNumber: 2, x: 3, y: 30 }],
            })
            emitPlotlyEvent(el.base, 'plotly_selected', {
                points: [{ curveNumber: 0, pointNumber: 0, x: 1, y: 10 }],
                range: { x: [0.5, 1.5], y: [5, 15] },
            })

            expect(relayoutSpy.calledOnce).to.be.true
            expect(relayoutSpy.firstCall.args[0].detail).to.deep.equal({
                xAxisMin: 0,
                xAxisMax: 5,
            })
            expect(clickSpy.calledOnce).to.be.true
            expect(clickSpy.firstCall.args[0].detail.points[0].x).to.equal(2)
            expect(hoverSpy.calledOnce).to.be.true
            expect(hoverSpy.firstCall.args[0].detail.points[0].y).to.equal(30)
            expect(selectSpy.calledOnce).to.be.true
            expect(selectSpy.firstCall.args[0].detail.range).to.deep.equal({
                x: [0.5, 1.5],
                y: [5, 15],
            })
        })
    })

    describe('imperative delegation', () => {
        it('delegates trace, view, and export methods to PlotService', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    .data=${[makeTrace({ name: 'Series A' })]}
                ></terra-plot>`
            )
            await waitForPlotReady(el)

            await el.addTrace(makeTrace({ name: 'Series B', y: [2, 4, 6] }))
            expect(el.getTraces()).to.have.lengthOf(2)

            await el.setAxisRange('x', [0, 10])
            expect(el.getAxisRange('x')).to.deep.equal([0, 10])
            await el.resetView()

            const dataUrl = await el.toImage({ format: 'svg' })
            expect(dataUrl).to.match(/^data:image\/svg\+xml/)
            expect(el.toCsv()).to.equal('x,Series A,Series B\n1,10,2\n2,20,4\n3,30,6')

            const clickStub = sinon.stub(HTMLAnchorElement.prototype, 'click')
            const createUrlStub = sinon
                .stub(URL, 'createObjectURL')
                .returns('blob:plot-csv')
            const revokeUrlStub = sinon.stub(URL, 'revokeObjectURL')

            el.downloadCsv('export-data')
            expect(createUrlStub.calledOnce).to.be.true
            expect(clickStub.calledOnce).to.be.true
            expect(revokeUrlStub.calledOnceWithExactly('blob:plot-csv')).to.be.true

            await el.removeTrace(1)
            expect(el.getTraces()).to.have.lengthOf(1)
            await el.clearTraces()
            expect(el.getTraces()).to.have.lengthOf(0)
        })
    })
})
