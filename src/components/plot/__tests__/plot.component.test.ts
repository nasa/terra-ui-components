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

        it('initializes an empty plot and normalizes traces added via addTrace and addTraces', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    plot-title="Imperative Init"
                    .colors=${['#aa0000', '#00aa00', '#0000aa']}
                    webgl-threshold="4"
                ></terra-plot>`
            )
            await el.updateComplete

            await el.addTrace({
                x: [1, 2],
                y: [3, 4],
                name: 'Dynamic 1',
            })

            let traces = el.getTraces()
            expect(traces).to.have.lengthOf(1)
            expect(traces[0].type).to.equal('scatter')
            expect(traces[0].line?.color).to.equal('#aa0000')

            await el.addTraces([
                {
                    x: [1, 2, 3, 4],
                    y: [10, 20, 30, 40],
                    name: 'Promoted WebGL',
                },
            ])

            traces = el.getTraces()
            expect(traces).to.have.lengthOf(2)
            expect(traces[1].type).to.equal('scattergl')
            expect(traces[1].line?.color).to.equal('#00aa00')
        })

        it('serializes concurrent un-awaited addTrace calls on an empty mount', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    .colors=${['#aa0000', '#00aa00']}
                ></terra-plot>`
            )
            await el.updateComplete

            await Promise.all([
                el.addTrace({ x: [1, 2], y: [3, 4], name: 'First' }),
                el.addTrace({ x: [1, 2], y: [5, 6], name: 'Second' }),
            ])

            const traces = el.getTraces()
            expect(traces.map(t => t.name)).to.deep.equal(['First', 'Second'])
            expect(traces.map(t => t.line?.color)).to.deep.equal([
                '#aa0000',
                '#00aa00',
            ])
        })

        it('aligns indices when addTraces filters out unsupported trace types', async () => {
            const warnStub = sinon.stub(console, 'warn')
            const el = await fixture<TerraPlot>(
                html`<terra-plot .data=${[makeTrace({ name: 'Base' })]}></terra-plot>`
            )
            await waitForPlotReady(el)

            await el.addTraces(
                [
                    makeTrace({ type: 'pie', name: 'Unsupported' }),
                    makeTrace({ type: 'bar', name: 'Inserted' }),
                ],
                [0, 0]
            )

            expect(warnStub.calledOnce).to.be.true
            expect(el.getTraces().map(t => t.name)).to.deep.equal([
                'Inserted',
                'Base',
            ])
        })

        it('re-initializes and remains interactive when removed and re-attached to the DOM', async () => {
            const host = await fixture<HTMLDivElement>(html`<div></div>`)
            const el = document.createElement('terra-plot') as TerraPlot
            el.data = [makeTrace({ name: 'Initial' })]
            host.appendChild(el)
            await waitForPlotReady(el)

            el.remove()
            expect(el.getTraces()).to.deep.equal([])

            host.appendChild(el)
            await waitForPlotReady(el)
            await waitUntil(() => el.getTraces().length === 1)
            expect(el.getTraces()[0].name).to.equal('Initial')

            await el.addTrace(makeTrace({ name: 'AfterReattach' }))
            expect(el.getTraces().map(t => t.name)).to.deep.equal([
                'Initial',
                'AfterReattach',
            ])
        })

        it('preserves imperatively added traces when non-data properties update', async () => {
            const el = await fixture<TerraPlot>(html`<terra-plot></terra-plot>`)
            await el.updateComplete

            await el.addTrace(makeTrace({ name: 'Imperative' }))
            expect(el.getTraces().map(t => t.name)).to.deep.equal(['Imperative'])

            el.plotTitle = 'Updated Title'
            await el.updateComplete
            await waitUntil(() => {
                const layout = (
                    el.base as unknown as {
                        layout?: { title?: { text?: string } }
                    }
                ).layout
                return layout?.title?.text === 'Updated Title'
            })

            expect(el.getTraces().map(t => t.name)).to.deep.equal(['Imperative'])

            el.data = [makeTrace({ name: 'Declarative' })]
            await el.updateComplete
            await waitUntil(() => el.getTraces()[0]?.name === 'Declarative')

            expect(el.getTraces().map(t => t.name)).to.deep.equal(['Declarative'])
        })

        it('serializes concurrent addTrace and removeTrace calls on an empty mount', async () => {
            const el = await fixture<TerraPlot>(html`<terra-plot></terra-plot>`)
            await el.updateComplete

            await Promise.all([
                el.addTrace(makeTrace({ name: 'A' })),
                el.addTrace(makeTrace({ name: 'B' })),
                el.removeTrace(0),
            ])

            expect(el.getTraces().map(t => t.name)).to.deep.equal(['B'])
        })
    })

    describe('accessibility', () => {
        it('sets role="figure" and derives aria-label from accessible-label, plot-title, or default', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    plot-title="Monthly Anomaly"
                    .data=${[makeTrace()]}
                ></terra-plot>`
            )
            await waitForPlotReady(el)
            await el.updateComplete

            expect(el.base.getAttribute('role')).to.equal('figure')
            expect(el.base.getAttribute('aria-label')).to.equal('Monthly Anomaly')

            el.accessibleLabel = 'Custom chart summary'
            await el.updateComplete
            expect(el.base.getAttribute('aria-label')).to.equal(
                'Custom chart summary'
            )

            const emptyEl = await fixture<TerraPlot>(html`<terra-plot></terra-plot>`)
            expect(emptyEl.base.getAttribute('aria-label')).to.equal(
                'Interactive plot'
            )
        })

        it('enhances modebar with toolbar semantics, aria-hidden SVGs, and aria-pressed toggles', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    tools="pan, box-zoom, reset-view, download"
                    .data=${[makeTrace()]}
                ></terra-plot>`
            )
            await waitForPlotReady(el)

            const modebar = el.shadowRoot?.querySelector('.modebar')
            expect(modebar?.getAttribute('role')).to.equal('toolbar')
            expect(modebar?.getAttribute('aria-label')).to.equal('Plot controls')
            expect(modebar?.getAttribute('focusgroup')).to.equal('toolbar wrap')

            const groups = el.shadowRoot?.querySelectorAll('.modebar-group') ?? []
            expect(groups.length).to.be.greaterThan(0)
            for (const group of groups) {
                expect(group.getAttribute('role')).to.equal('group')
            }

            const svgs = el.shadowRoot?.querySelectorAll('.modebar-btn svg') ?? []
            expect(svgs.length).to.be.greaterThan(0)
            for (const svg of svgs) {
                expect(svg.getAttribute('aria-hidden')).to.equal('true')
            }

            const panBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(
                '.modebar-btn[data-val="pan"]'
            )
            const zoomBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(
                '.modebar-btn[data-val="zoom"]'
            )
            const downloadBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(
                '.modebar-btn[data-title*="Download"]'
            )

            expect(panBtn?.hasAttribute('aria-pressed')).to.be.true
            expect(zoomBtn?.hasAttribute('aria-pressed')).to.be.true
            expect(downloadBtn?.hasAttribute('aria-pressed')).to.be.false

            panBtn?.click()
            expect(panBtn?.getAttribute('aria-pressed')).to.equal('true')
            expect(zoomBtn?.getAttribute('aria-pressed')).to.equal('false')

            await expect(el).to.be.accessible()
        })

        it('supports roving tabindex and arrow/Home/End keyboard navigation when focusGroup is unsupported', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    tools="pan, box-zoom, download"
                    .data=${[makeTrace()]}
                ></terra-plot>`
            )
            await waitForPlotReady(el)

            const buttons = Array.from(
                el.shadowRoot?.querySelectorAll<HTMLButtonElement>('.modebar-btn') ??
                    []
            )
            expect(buttons.length).to.be.at.least(3)

            if (!('focusGroup' in HTMLElement.prototype)) {
                expect(buttons[0].tabIndex).to.equal(0)
                expect(buttons[1].tabIndex).to.equal(-1)

                const sendKey = (key: string) => {
                    const active =
                        (el.shadowRoot?.activeElement as HTMLElement | null) ??
                        buttons[0]
                    active.dispatchEvent(
                        new KeyboardEvent('keydown', {
                            key,
                            bubbles: true,
                            composed: true,
                        })
                    )
                }

                buttons[0].focus()
                sendKey('ArrowRight')
                expect(buttons[1].tabIndex).to.equal(0)
                expect(buttons[0].tabIndex).to.equal(-1)

                sendKey('End')
                expect(buttons[buttons.length - 1].tabIndex).to.equal(0)

                sendKey('Home')
                expect(buttons[0].tabIndex).to.equal(0)

                sendKey('ArrowLeft')
                expect(buttons[buttons.length - 1].tabIndex).to.equal(0)
            }
        })

        it('announces silent toolbar and imperative export/reset actions in a status live region', async () => {
            const el = await fixture<TerraPlot>(
                html`<terra-plot
                    tools="pan, reset-view"
                    .data=${[makeTrace({ name: 'Series' })]}
                ></terra-plot>`
            )
            await waitForPlotReady(el)

            const status = el.shadowRoot?.querySelector('[role="status"]')
            expect(status).to.exist

            const resetBtn = el.shadowRoot?.querySelector<HTMLButtonElement>(
                '.modebar-btn[data-attr="zoom"][data-val="reset"]'
            )
            resetBtn?.click()
            await el.updateComplete
            expect(status?.textContent?.trim()).to.equal('Plot view reset')

            sinon.stub(URL, 'createObjectURL').returns('blob:a11y-csv')
            sinon.stub(URL, 'revokeObjectURL')
            sinon.stub(HTMLAnchorElement.prototype, 'click')

            el.downloadCsv('a11y-export')
            await el.updateComplete
            expect(status?.textContent?.trim()).to.equal('Downloading plot CSV')

            await el.relayout({ 'title.text': 'Relayout Title' })
            expect(
                el.shadowRoot?.querySelector('.gtitle')?.part.contains('plot-title')
            ).to.be.true

            const emptyEl = await fixture<TerraPlot>(html`<terra-plot></terra-plot>`)
            await emptyEl.resetView()
            emptyEl.downloadCsv('empty')
            await emptyEl.updateComplete
            expect(
                emptyEl.shadowRoot
                    ?.querySelector('[role="status"]')
                    ?.textContent?.trim()
            ).to.equal('')
        })
    })
})
