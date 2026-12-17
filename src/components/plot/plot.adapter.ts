import { isPlainObject } from '../../utilities/object.js'
import type {
    PlotConfig,
    PlotEmbeddedConfig,
    PlotLayout,
    PlotTool,
    PlotToolsInput,
    PlotTrace,
    PlotTraceType,
    TerraPlotRelayoutDetail,
} from './plot.types.js'

/**
 * Point-count threshold at which SVG `scatter` traces auto-promote to GPU-accelerated `scattergl`.
 * Keeping smaller charts on SVG avoids exhausting browsers' ~8–16 active WebGL context limit
 * on pages with multiple plots, while preventing SVG DOM slowdowns on dense data sets.
 */
export const DEFAULT_WEBGL_THRESHOLD = 10_000
export const DEFAULT_PLOT_COLORS: string[] = [
    '#1f77b4',
    '#ff7f0e',
    '#2ca02c',
    '#d62728',
    '#9467bd',
    '#8c564b',
    '#e377c2',
    '#7f7f7f',
    '#bcbd22',
    '#17becf',
]

/**
 * Trace types compiled into `vendor/plotly-terra.min.js` (`--traces scatter,scattergl,bar`).
 * Must stay in sync with `scripts/build-plotly-bundle.js` when adding or removing trace types.
 */
const SUPPORTED_TRACE_TYPES = new Set(['scatter', 'scattergl', 'bar'])
const DEFAULT_PLOT_TOOLS: PlotTool[] = [
    'pan',
    'box-zoom',
    'zoom-in',
    'zoom-out',
    'reset-view',
    'download',
]
/**
 * Maps Terra's semantic tool names to Plotly's internal modebar button IDs so callers can
 * declare a positive allow-list (`tools`) instead of Plotly's inverted `modeBarButtonsToRemove` blacklist.
 */
const TOOL_TO_MODEBAR_BUTTONS: Record<PlotTool, string[]> = {
    pan: ['pan2d'],
    'box-zoom': ['zoom2d'],
    'zoom-in': ['zoomIn2d'],
    'zoom-out': ['zoomOut2d'],
    'box-select': ['select2d'],
    'lasso-select': ['lasso2d'],
    'reset-view': ['autoScale2d', 'resetScale2d'],
    'hover-mode': ['hoverClosestCartesian', 'hoverCompareCartesian'],
    download: ['toImage'],
}

/**
 * Parses an embedded `<script type="application/json">` payload into a partial plot config.
 * Fails gracefully by warning and returning `null` on invalid JSON or non-object roots so
 * malformed author markup never crashes `<terra-plot>`. Valid top-level fields are retained
 * even if a sibling field has the wrong shape (e.g., non-array `data` is ignored).
 */
export function parseEmbeddedPlotJson(raw: string): PlotEmbeddedConfig | null {
    const userMessage = 'Terra Plot failed to parse its embedded plot JSON'
    const hasOneRequired = (parsed: Record<string, unknown>) => {
        return (
            Array.isArray(parsed.data) ||
            isPlainObject(parsed.layout) ||
            isPlainObject(parsed.config)
        )
    }

    try {
        const parsed = JSON.parse(raw)

        if (isPlainObject(parsed) && hasOneRequired(parsed)) {
            const result: PlotEmbeddedConfig = {
                ...(isPlainObject(parsed.config) && { config: parsed.config }),
                ...(Array.isArray(parsed.data) && { data: parsed.data }),
                ...(isPlainObject(parsed.layout) && { layout: parsed.layout }),
            }

            return result
        }

        throw TypeError(
            'The provided plot JSON does not match the shape of an embedded plot, which will contain one or more of {config, data, layout}.'
        )
    } catch (error) {
        if (error instanceof Error) {
            console.warn(`${userMessage} with this error: ${error.message}`)
        }

        return null
    }
}

/**
 * Combines slotted JSON defaults with explicit component attributes/properties.
 * Explicit inputs take precedence, with one intentional exception: an empty explicit `data`
 * array (the component's default) yields to non-empty embedded `data`. `layout` and `config`
 * are shallow-merged so explicit overrides do not erase unrelated embedded keys.
 */
export function mergePlotInputs(
    embedded: PlotEmbeddedConfig | null,
    explicit: PlotEmbeddedConfig
): PlotEmbeddedConfig {
    return {
        data: explicit.data?.length ? explicit.data : (embedded?.data ?? []),
        layout: { ...embedded?.layout, ...explicit?.layout },
        config: { ...embedded?.config, ...explicit?.config },
    }
}

/**
 * Determines the concrete Plotly trace type to render for a single trace.
 * Omitted or `'scatter'` types promote to `'scattergl'` when `max(x.length, y.length) >= webglThreshold`
 * (pass `Infinity` to disable WebGL promotion). Explicit `'scattergl'` and `'bar'` types are
 * preserved verbatim; unsupported trace types log a warning and return `null` so callers can filter them out.
 * This invariant of "omitted trace type means scatter(gl)" follows Plotly.js convention.
 */
export function resolveTraceType(
    trace: PlotTrace,
    webglThreshold = DEFAULT_WEBGL_THRESHOLD
): PlotTraceType | null {
    switch (trace.type) {
        case 'bar':
        case 'scattergl':
            return trace.type
        default:
            if (trace.type && !SUPPORTED_TRACE_TYPES.has(String(trace.type))) {
                console.warn(
                    `Trace type ${trace.type} is not yet supported by Terra Plot`
                )

                return null
            }

            if (!trace.type || trace.type === 'scatter') {
                const pointCount = Math.max(
                    trace.x?.length ?? 0,
                    trace.y?.length ?? 0
                )

                return pointCount >= webglThreshold ? 'scattergl' : 'scatter'
            }

            return null
    }
}

/**
 * Produces a render-ready copy of `traces` without mutating caller objects.
 * Drops unsupported trace types, applies auto-WebGL promotion, and assigns cycling palette colors
 * to the channel matching each trace's visual representation (`line.color` for line/default scatter,
 * `marker.color` for marker scatter and bar, both for `'lines+markers'`) without overriding
 * caller-supplied colors or injecting `mode: 'lines'` onto marker/bar traces.
 */
export function normalizeTraces(
    traces: PlotTrace[],
    options: { colors?: string[]; webglThreshold?: number; colorOffset?: number } = {}
): PlotTrace[] {
    const {
        colors = DEFAULT_PLOT_COLORS,
        webglThreshold = DEFAULT_WEBGL_THRESHOLD,
        colorOffset = 0,
    } = options
    const palette = colors.length > 0 ? colors : DEFAULT_PLOT_COLORS
    const normalizedTraces: PlotTrace[] = []

    for (let i = 0; i < traces.length; i += 1) {
        // do not mutate the referenced trace
        const trace: PlotTrace = { ...traces[i] }
        const resolved = resolveTraceType(trace, webglThreshold)

        if (resolved) {
            trace.type = resolved

            const color = palette[(colorOffset + i) % palette.length]
            // apply color via palette to line-based visualizations
            if (
                trace.type !== 'bar' &&
                (!trace.mode || trace.mode.includes('lines'))
            ) {
                trace.line = { ...trace.line, color: trace.line?.color ?? color }
            }

            // apply color via palette to bar and marker-based visualizations
            if (trace.type === 'bar' || trace.mode?.includes('markers')) {
                trace.marker = {
                    ...trace.marker,
                    color: trace.marker?.color ?? color,
                }
            }

            normalizedTraces.push(trace)
        }
    }

    return normalizedTraces
}

/**
 * Translates Terra's declarative `tools` allow-list (or `'all'` / `'none'` shorthand) into a
 * Plotly `config` object with `displaylogo: false` and `responsive: true` by default.
 * Any keys in `explicitConfig` are merged last as an escape hatch and override derived defaults.
 */
export function resolvePlotConfig(
    tools?: PlotToolsInput,
    explicitConfig?: PlotConfig
): PlotConfig {
    // yes, this casing inconsistency is from Plotly.js
    const commonConfig = { displaylogo: false, responsive: true }
    const availableTools = new Set(tools ?? DEFAULT_PLOT_TOOLS)
    const disabledTools = Object.entries(TOOL_TO_MODEBAR_BUTTONS).flatMap(
        ([tool, buttons]) => {
            // returning this match to invert "disallow / remove" to "allow / include"
            return availableTools.has(tool) ? [] : buttons
        }
    )

    switch (true) {
        case tools === 'none':
            return {
                displayModeBar: false,
                ...commonConfig,
                ...explicitConfig,
            }
        case tools === 'all':
            return {
                displayModeBar: true,
                ...commonConfig,
                modeBarButtonsToRemove: [],
                ...explicitConfig,
            }
        default:
            return {
                displayModeBar: true,
                ...commonConfig,
                modeBarButtonsToRemove: disabledTools,
                ...explicitConfig,
            }
    }
}

/**
 * Merges top-level convenience attributes (`plotTitle`, `xTitle`, `yTitle`, `showLegend`) into
 * a non-mutated copy of `layout`. Explicit fields inside `layout` always take precedence, and
 * filling in an axis title preserves sibling axis properties (such as `type` or `range`).
 */
export function resolvePlotLayout(
    layout?: PlotLayout,
    overrides?: {
        plotTitle?: string
        xTitle?: string
        yTitle?: string
        showLegend?: boolean
    }
): PlotLayout {
    const shallowCopy: PlotLayout = { ...layout }

    if (overrides?.plotTitle && shallowCopy.title === undefined) {
        shallowCopy.title = { text: overrides.plotTitle }
    }

    if (overrides?.xTitle && shallowCopy.xaxis?.title === undefined) {
        shallowCopy.xaxis = {
            ...shallowCopy.xaxis,
            title: { text: overrides.xTitle },
        }
    }

    if (overrides?.yTitle && shallowCopy.yaxis?.title === undefined) {
        shallowCopy.yaxis = {
            ...shallowCopy.yaxis,
            title: { text: overrides.yTitle },
        }
    }

    if (overrides?.showLegend !== undefined && shallowCopy.showlegend === undefined) {
        shallowCopy.showlegend = overrides.showLegend
    }

    return shallowCopy
}

/**
 * Normalizes a raw `plotly_relayout` event payload into Terra's structured viewport detail.
 * Checks value types rather than truthiness so numeric `0` axis bounds are preserved,
 * supports both flat (`'xaxis.range[0]'`) and array (`'xaxis.range'`) forms, and returns `null`
 * when no axis range or autorange keys changed so callers can suppress non-viewport relayouts.
 */
export function extractRelayoutDetail(
    event: Record<string, unknown>
): TerraPlotRelayoutDetail | null {
    const hasUsableValue = (test: unknown): test is string | number =>
        typeof test !== 'undefined' &&
        test !== null &&
        test !== '' &&
        (typeof test === 'number' || typeof test === 'string')

    // NOTE: Plotly may use a stringified dot notation in their partial patch API. Because the patch is partial, there is no referenced object passed on the event.
    const xAxisStartVal = Array.isArray(event['xaxis.range'])
        ? event['xaxis.range'][0]
        : event['xaxis.range[0]']
    const xAxisEndVal = Array.isArray(event['xaxis.range'])
        ? event['xaxis.range'][1]
        : event['xaxis.range[1]']
    const yAxisStartVal = Array.isArray(event['yaxis.range'])
        ? event['yaxis.range'][0]
        : event['yaxis.range[0]']
    const yAxisEndVal = Array.isArray(event['yaxis.range'])
        ? event['yaxis.range'][1]
        : event['yaxis.range[1]']

    // NOTE: Axes may be reversed (e.g. larger numbers at the bottom/left edge), so [0]/[1] represent the left/right or bottom/top edges rather than numeric min/max. Mapped to *Min/*Max for backwards compatibility. Returning a sparse object avoids overwriting unchanged axis state when spread.
    const layout: TerraPlotRelayoutDetail = {
        ...(hasUsableValue(xAxisStartVal) && {
            xAxisMin: xAxisStartVal,
        }),
        ...(hasUsableValue(xAxisEndVal) && {
            xAxisMax: xAxisEndVal,
        }),
        ...(hasUsableValue(yAxisStartVal) && {
            yAxisMin: yAxisStartVal,
        }),
        ...(hasUsableValue(yAxisEndVal) && {
            yAxisMax: yAxisEndVal,
        }),
        ...(typeof event['xaxis.autorange'] === 'boolean' && {
            xAutorange: event['xaxis.autorange'],
        }),
        ...(typeof event['yaxis.autorange'] === 'boolean' && {
            yAutorange: event['yaxis.autorange'],
        }),
    }

    // NOTE: The `layout` object is build only with keys that contain values.
    const hasNoValues = Object.keys(layout).length === 0

    return hasNoValues ? null : layout
}

/**
 * Parses the declarative `tools` HTML attribute into a `PlotToolsInput` value.
 * Supports `'all'` / `'none'` shorthands, a JSON array string, or a comma-separated
 * list of tool names.
 */
export function parseToolsAttribute(
    value: string | null
): PlotToolsInput | undefined {
    if (!value) {
        return undefined
    }

    const trimmed = value.trim()
    if (!trimmed) {
        return undefined
    }

    if (trimmed === 'all' || trimmed === 'none') {
        return trimmed
    }

    if (trimmed.startsWith('[')) {
        try {
            const parsed = JSON.parse(trimmed)
            if (Array.isArray(parsed)) {
                return parsed.filter(
                    (item): item is PlotTool => typeof item === 'string'
                )
            }

            console.warn(
                'Terra Plot expected a JSON array or comma-separated list for "tools".'
            )
        } catch (error) {
            console.warn(
                `Terra Plot failed to parse "tools" JSON attribute: ${error instanceof Error ? error.message : String(error)}`
            )
        }

        return undefined
    }

    const tools = trimmed
        .split(',')
        .map(tool => tool.trim())
        .filter(Boolean) as PlotTool[]

    return tools.length > 0 ? tools : undefined
}
