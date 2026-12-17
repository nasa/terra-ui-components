import { expect } from '@open-wc/testing'
import sinon from 'sinon'
import {
    DEFAULT_PLOT_COLORS,
    DEFAULT_WEBGL_THRESHOLD,
    extractRelayoutDetail,
    mergePlotInputs,
    normalizeTraces,
    parseEmbeddedPlotJson,
    parseToolsAttribute,
    resolvePlotConfig,
    resolvePlotLayout,
    resolveTraceType,
} from '../plot.adapter.js'
import type { PlotLayout, PlotTrace } from '../plot.types.js'

function makeTrace(overrides: Partial<PlotTrace> = {}): PlotTrace {
    return {
        x: [1, 2, 3],
        y: [10, 20, 30],
        ...overrides,
    }
}

describe('plot.adapter', () => {
    afterEach(() => {
        sinon.restore()
    })

    describe('parseEmbeddedPlotJson', () => {
        it('parses valid { data, layout, config } JSON', () => {
            const raw = JSON.stringify({
                data: [{ type: 'bar', x: ['Jan', 'Feb'], y: [12, 18] }],
                layout: { title: 'Monthly Totals' },
                config: { scrollZoom: true },
            })

            const result = parseEmbeddedPlotJson(raw)

            expect(result).to.deep.equal({
                data: [{ type: 'bar', x: ['Jan', 'Feb'], y: [12, 18] }],
                layout: { title: 'Monthly Totals' },
                config: { scrollZoom: true },
            })
        })

        it('ignores malformed individual fields without crashing', () => {
            const raw = JSON.stringify({
                data: 'not-an-array',
                layout: ['not-an-object'],
                config: { responsive: false },
            })

            const result = parseEmbeddedPlotJson(raw)

            expect(result).to.deep.equal({
                config: { responsive: false },
            })
        })

        it('warns and returns null on invalid JSON syntax', () => {
            const warnStub = sinon.stub(console, 'warn')

            const result = parseEmbeddedPlotJson('{ invalid json')

            expect(result).to.be.null
            expect(warnStub.calledOnce).to.be.true
        })

        it('warns and returns null on non-object JSON payloads', () => {
            const warnStub = sinon.stub(console, 'warn')

            expect(parseEmbeddedPlotJson('[]')).to.be.null
            expect(parseEmbeddedPlotJson('null')).to.be.null
            expect(parseEmbeddedPlotJson('"text"')).to.be.null
            expect(parseEmbeddedPlotJson('42')).to.be.null
            expect(warnStub.callCount).to.equal(4)
        })

        it('warns and returns null when layout or config is the only field and has the wrong shape', () => {
            const warnStub = sinon.stub(console, 'warn')

            expect(parseEmbeddedPlotJson('{"layout": 123}')).to.be.null
            expect(parseEmbeddedPlotJson('{"config": "bad"}')).to.be.null
            expect(parseEmbeddedPlotJson('{"data": "bad", "layout": 123}')).to.be.null
            expect(warnStub.callCount).to.equal(3)
        })
    })

    describe('mergePlotInputs', () => {
        it('uses embedded data, layout, and config when explicit inputs are empty', () => {
            const embedded = {
                data: [makeTrace({ name: 'Embedded' })],
                layout: { showlegend: true },
                config: { scrollZoom: true },
            }

            const merged = mergePlotInputs(embedded, { data: [] })

            expect(merged).to.deep.equal(embedded)
        })

        it('prefers non-empty explicit data over embedded data', () => {
            const embedded = { data: [makeTrace({ name: 'Embedded' })] }
            const explicit = { data: [makeTrace({ name: 'Explicit' })] }

            const merged = mergePlotInputs(embedded, explicit)

            expect(merged.data).to.deep.equal(explicit.data)
        })

        it('merges layout and config with explicit keys overriding embedded keys', () => {
            const embedded = {
                layout: { title: 'Old', showlegend: true },
                config: { scrollZoom: true, responsive: true },
            }
            const explicit = {
                layout: { title: 'New' },
                config: { scrollZoom: false },
            }

            const merged = mergePlotInputs(embedded, explicit)

            expect(merged.layout).to.deep.equal({
                title: 'New',
                showlegend: true,
            })
            expect(merged.config).to.deep.equal({
                scrollZoom: false,
                responsive: true,
            })
        })

        it('handles null embedded input cleanly', () => {
            const explicit = {
                data: [makeTrace()],
                layout: { barmode: 'group' as const },
            }

            const merged = mergePlotInputs(null, explicit)

            expect(merged).to.deep.equal({
                data: explicit.data,
                layout: { barmode: 'group' },
                config: {},
            })
        })
    })

    describe('resolveTraceType', () => {
        it('keeps scatter below the WebGL threshold', () => {
            const omitted = makeTrace({ x: [1, 2], y: [3, 4] })
            const explicit = makeTrace({ type: 'scatter', x: [1, 2], y: [3, 4] })

            expect(resolveTraceType(omitted, DEFAULT_WEBGL_THRESHOLD)).to.equal(
                'scatter'
            )
            expect(resolveTraceType(explicit, DEFAULT_WEBGL_THRESHOLD)).to.equal(
                'scatter'
            )
        })

        it('promotes scatter to scattergl at or above threshold (including y longer than x)', () => {
            const atThreshold = makeTrace({
                type: 'scatter',
                x: [1, 2],
                y: Array.from({ length: 100 }, (_, i) => i),
            })

            expect(resolveTraceType(atThreshold, 100)).to.equal('scattergl')
        })

        it('respects Infinity threshold to disable WebGL promotion', () => {
            const largeTrace = makeTrace({
                x: Array.from({ length: 20_000 }, (_, i) => i),
                y: Array.from({ length: 20_000 }, (_, i) => i),
            })

            expect(resolveTraceType(largeTrace, Number.POSITIVE_INFINITY)).to.equal(
                'scatter'
            )
        })

        it('preserves explicit scattergl and bar regardless of point count', () => {
            expect(resolveTraceType(makeTrace({ type: 'scattergl' }), 1000)).to.equal(
                'scattergl'
            )
            expect(
                resolveTraceType(
                    makeTrace({
                        type: 'bar',
                        x: Array.from({ length: 50 }, (_, i) => i),
                        y: Array.from({ length: 50 }, (_, i) => i),
                    }),
                    10
                )
            ).to.equal('bar')
        })

        it('warns and returns null for unsupported trace types', () => {
            const warnStub = sinon.stub(console, 'warn')

            const resolved = resolveTraceType(makeTrace({ type: 'pie' }))

            expect(resolved).to.be.null
            expect(warnStub.calledOnce).to.be.true
        })
    })

    describe('normalizeTraces', () => {
        it('assigns palette line.color to default scatter traces without mutating input', () => {
            const input = makeTrace({ name: 'Series A' })

            const [normalized] = normalizeTraces([input])

            expect(normalized.type).to.equal('scatter')
            expect(normalized.line?.color).to.equal(DEFAULT_PLOT_COLORS[0])
            expect(input.line).to.be.undefined
            expect(input.type).to.be.undefined
        })

        it('assigns palette marker.color to marker scatter traces without forcing mode lines', () => {
            const [normalized] = normalizeTraces([makeTrace({ mode: 'markers' })])

            expect(normalized.mode).to.equal('markers')
            expect(normalized.marker?.color).to.equal(DEFAULT_PLOT_COLORS[0])
            expect(normalized.line).to.be.undefined
        })

        it('assigns both line.color and marker.color for lines+markers', () => {
            const [normalized] = normalizeTraces([
                makeTrace({ mode: 'lines+markers' }),
            ])

            expect(normalized.line?.color).to.equal(DEFAULT_PLOT_COLORS[0])
            expect(normalized.marker?.color).to.equal(DEFAULT_PLOT_COLORS[0])
        })

        it('assigns palette marker.color to bar traces without injecting mode lines', () => {
            const [normalized] = normalizeTraces([makeTrace({ type: 'bar' })])

            expect(normalized.type).to.equal('bar')
            expect(normalized.mode).to.be.undefined
            expect(normalized.marker?.color).to.equal(DEFAULT_PLOT_COLORS[0])
            expect(normalized.line).to.be.undefined
        })

        it('preserves caller-specified line.color and marker.color', () => {
            const [lineTrace, markerTrace] = normalizeTraces([
                makeTrace({ line: { color: '#000000', width: 3 } }),
                makeTrace({
                    type: 'bar',
                    marker: { color: '#abcdef', opacity: 0.8 },
                }),
            ])

            expect(lineTrace.line).to.deep.equal({ color: '#000000', width: 3 })
            expect(markerTrace.marker).to.deep.equal({
                color: '#abcdef',
                opacity: 0.8,
            })
        })

        it('cycles through custom palette when trace count exceeds palette length', () => {
            const traces = [makeTrace(), makeTrace(), makeTrace()]

            const normalized = normalizeTraces(traces, {
                colors: ['#111111', '#222222'],
            })

            expect(normalized.map(t => t.line?.color)).to.deep.equal([
                '#111111',
                '#222222',
                '#111111',
            ])
        })

        it('falls back to DEFAULT_PLOT_COLORS when an empty colors array is passed', () => {
            const [normalized] = normalizeTraces([makeTrace()], { colors: [] })

            expect(normalized.line?.color).to.equal(DEFAULT_PLOT_COLORS[0])
        })

        it('offsets palette indexing when colorOffset is supplied', () => {
            const normalized = normalizeTraces([makeTrace(), makeTrace()], {
                colors: ['#111111', '#222222', '#333333'],
                colorOffset: 1,
            })

            expect(normalized.map(t => t.line?.color)).to.deep.equal([
                '#222222',
                '#333333',
            ])
        })

        it('promotes large scatter traces to scattergl at webglThreshold', () => {
            const large = makeTrace({
                x: Array.from({ length: 50 }, (_, i) => i),
                y: Array.from({ length: 50 }, (_, i) => i),
            })

            const [normalized] = normalizeTraces([large], { webglThreshold: 50 })

            expect(normalized.type).to.equal('scattergl')
        })

        it('filters out unsupported trace types gracefully with a warning', () => {
            const warnStub = sinon.stub(console, 'warn')

            const normalized = normalizeTraces([
                makeTrace({ type: 'pie' }),
                makeTrace({ type: 'bar', name: 'Valid' }),
            ])

            expect(normalized).to.have.lengthOf(1)
            expect(normalized[0].name).to.equal('Valid')
            expect(warnStub.calledOnce).to.be.true
        })
    })

    describe('resolvePlotConfig', () => {
        it('uses default tools and removes select, lasso, and hover modebar buttons', () => {
            const config = resolvePlotConfig()

            expect(config.displayModeBar).to.be.true
            expect(config.displaylogo).to.be.false
            expect(config.responsive).to.be.true
            expect(config.modeBarButtonsToRemove).to.have.members([
                'select2d',
                'lasso2d',
                'hoverClosestCartesian',
                'hoverCompareCartesian',
            ])
        })

        it('hides the modebar when tools is "none"', () => {
            const config = resolvePlotConfig('none')

            expect(config.displayModeBar).to.be.false
            expect(config.displaylogo).to.be.false
            expect(config.responsive).to.be.true
        })

        it('keeps all modebar buttons when tools is "all"', () => {
            const config = resolvePlotConfig('all')

            expect(config.displayModeBar).to.be.true
            expect(config.modeBarButtonsToRemove).to.deep.equal([])
        })

        it('keeps buttons for custom PlotTool[] selections', () => {
            const config = resolvePlotConfig([
                'box-select',
                'lasso-select',
                'hover-mode',
            ])

            expect(config.modeBarButtonsToRemove).to.not.include('select2d')
            expect(config.modeBarButtonsToRemove).to.not.include('lasso2d')
            expect(config.modeBarButtonsToRemove).to.not.include(
                'hoverClosestCartesian'
            )
            expect(config.modeBarButtonsToRemove).to.include('pan2d')
            expect(config.modeBarButtonsToRemove).to.include('toImage')
        })

        it('allows explicit config properties to override derived defaults', () => {
            const config = resolvePlotConfig('none', {
                displayModeBar: 'hover',
                scrollZoom: true,
                responsive: false,
            })

            expect(config.displayModeBar).to.equal('hover')
            expect(config.scrollZoom).to.be.true
            expect(config.responsive).to.be.false
        })
    })

    describe('resolvePlotLayout', () => {
        it('applies convenience overrides when layout is omitted', () => {
            const resolved = resolvePlotLayout(undefined, {
                plotTitle: 'Temperature',
                xTitle: 'Date',
                yTitle: 'Kelvin',
                showLegend: true,
            })

            expect(resolved).to.deep.equal({
                title: { text: 'Temperature' },
                xaxis: { title: { text: 'Date' } },
                yaxis: { title: { text: 'Kelvin' } },
                showlegend: true,
            })
        })

        it('lets explicit layout fields take precedence over convenience overrides', () => {
            const resolved = resolvePlotLayout(
                {
                    title: 'Explicit Title',
                    xaxis: { title: { text: 'Explicit X' } },
                    yaxis: { title: 'Explicit Y' },
                    showlegend: false,
                },
                {
                    plotTitle: 'Ignored Title',
                    xTitle: 'Ignored X',
                    yTitle: 'Ignored Y',
                    showLegend: true,
                }
            )

            expect(resolved.title).to.equal('Explicit Title')
            expect(resolved.xaxis?.title).to.deep.equal({ text: 'Explicit X' })
            expect(resolved.yaxis?.title).to.equal('Explicit Y')
            expect(resolved.showlegend).to.be.false
        })

        it('preserves sibling axis properties when filling in xTitle and yTitle', () => {
            const resolved = resolvePlotLayout(
                {
                    xaxis: { type: 'date' },
                    yaxis: { range: [0, 100] },
                },
                { xTitle: 'Time', yTitle: 'Value' }
            )

            expect(resolved.xaxis).to.deep.equal({
                type: 'date',
                title: { text: 'Time' },
            })
            expect(resolved.yaxis).to.deep.equal({
                range: [0, 100],
                title: { text: 'Value' },
            })
        })

        it('does not mutate the input layout object', () => {
            const layout: PlotLayout = { xaxis: { type: 'linear' } }

            resolvePlotLayout(layout, { plotTitle: 'Title', xTitle: 'X' })

            expect(layout).to.deep.equal({ xaxis: { type: 'linear' } })
        })
    })

    describe('extractRelayoutDetail', () => {
        it('preserves numeric 0 bounds', () => {
            const detail = extractRelayoutDetail({
                'xaxis.range[0]': 0,
                'xaxis.range[1]': 10,
                'yaxis.range[0]': -5,
                'yaxis.range[1]': 0,
            })

            expect(detail).to.deep.equal({
                xAxisMin: 0,
                xAxisMax: 10,
                yAxisMin: -5,
                yAxisMax: 0,
            })
        })

        it('preserves ISO date string bounds', () => {
            const detail = extractRelayoutDetail({
                'xaxis.range[0]': '2026-01-01T00:00:00Z',
                'xaxis.range[1]': '2026-01-31T23:59:59Z',
            })

            expect(detail).to.deep.equal({
                xAxisMin: '2026-01-01T00:00:00Z',
                xAxisMax: '2026-01-31T23:59:59Z',
            })
        })

        it('supports array-form xaxis.range and yaxis.range', () => {
            const detail = extractRelayoutDetail({
                'xaxis.range': [0, 50],
                'yaxis.range': ['2026-01-01', '2026-02-01'],
            })

            expect(detail).to.deep.equal({
                xAxisMin: 0,
                xAxisMax: 50,
                yAxisMin: '2026-01-01',
                yAxisMax: '2026-02-01',
            })
        })

        it('extracts xAutorange and yAutorange flags', () => {
            const detail = extractRelayoutDetail({
                'xaxis.autorange': true,
                'yaxis.autorange': true,
            })

            expect(detail).to.deep.equal({
                xAutorange: true,
                yAutorange: true,
            })
        })

        it('returns null when no recognized relayout keys are present', () => {
            const detail = extractRelayoutDetail({
                width: 800,
                'title.text': 'Updated',
            })

            expect(detail).to.be.null
        })
    })

    describe('parseToolsAttribute', () => {
        it('returns undefined for null, empty, or whitespace-only values', () => {
            expect(parseToolsAttribute(null)).to.be.undefined
            expect(parseToolsAttribute('')).to.be.undefined
            expect(parseToolsAttribute('   ')).to.be.undefined
        })

        it('parses all and none shorthands', () => {
            expect(parseToolsAttribute(' all ')).to.equal('all')
            expect(parseToolsAttribute('none')).to.equal('none')
        })

        it('parses a JSON array and filters non-string items', () => {
            expect(parseToolsAttribute('["pan", 123, "box-zoom"]')).to.deep.equal([
                'pan',
                'box-zoom',
            ])
        })

        it('parses a trimmed comma-separated tool list', () => {
            expect(
                parseToolsAttribute(' pan , , reset-view , download ')
            ).to.deep.equal(['pan', 'reset-view', 'download'])
        })

        it('warns and returns undefined for malformed JSON arrays', () => {
            const warnStub = sinon.stub(console, 'warn')

            expect(parseToolsAttribute('[not valid json')).to.be.undefined
            expect(warnStub.calledOnce).to.be.true
        })
    })
})
