export type PlotDatum = number | string | Date | null

export type PlotTraceType = 'scatter' | 'scattergl' | 'bar' | (string & {})

export type PlotTraceMode =
    | 'lines'
    | 'markers'
    | 'lines+markers'
    | 'text'
    | 'none'
    | (string & {})

export interface PlotLineStyle {
    color?: string
    width?: number
    dash?:
        | 'solid'
        | 'dot'
        | 'dash'
        | 'longdash'
        | 'dashdot'
        | 'longdashdot'
        | (string & {})
    shape?: 'linear' | 'spline' | 'hv' | 'vh' | 'hvh' | 'vhv'
    [key: string]: unknown
}

export interface PlotMarkerStyle {
    color?: string | string[] | number[]
    size?: number | number[]
    symbol?: string | string[]
    opacity?: number
    line?: { color?: string; width?: number; [key: string]: unknown }
    [key: string]: unknown
}

export interface PlotTrace {
    type?: PlotTraceType
    mode?: PlotTraceMode
    name?: string
    x?: PlotDatum[]
    y?: PlotDatum[]
    text?: string | string[]
    hovertemplate?: string
    line?: PlotLineStyle
    marker?: PlotMarkerStyle
    visible?: boolean | 'legendonly'
    xaxis?: string
    yaxis?: string
    [key: string]: unknown
}

export interface PlotAxisTitle {
    text?: string
    font?: Record<string, unknown>
    standoff?: number
    [key: string]: unknown
}

export interface PlotAxis {
    title?: string | PlotAxisTitle
    range?: [PlotDatum, PlotDatum]
    autorange?: boolean | 'reversed'
    type?: '-' | 'linear' | 'log' | 'date' | 'category' | 'multicategory'
    showgrid?: boolean
    zeroline?: boolean
    [key: string]: unknown
}

export interface PlotLayout {
    title?: string | { text?: string; [key: string]: unknown }
    xaxis?: PlotAxis
    yaxis?: PlotAxis
    yaxis2?: PlotAxis
    barmode?: 'stack' | 'group' | 'overlay' | 'relative'
    showlegend?: boolean
    uirevision?: string | number
    hovermode?: 'x' | 'y' | 'closest' | 'x unified' | 'y unified' | false
    margin?: { l?: number; r?: number; t?: number; b?: number; pad?: number }
    [key: string]: unknown
}

export type PlotTool =
    | 'pan'
    | 'box-zoom'
    | 'zoom-in'
    | 'zoom-out'
    | 'box-select'
    | 'lasso-select'
    | 'reset-view'
    | 'hover-mode'
    | 'download'

export type PlotToolsInput = PlotTool[] | 'all' | 'none'

export interface PlotConfig {
    displayModeBar?: boolean | 'hover'
    displaylogo?: boolean
    responsive?: boolean
    scrollZoom?: boolean
    staticPlot?: boolean
    editable?: boolean
    modeBarButtonsToRemove?: string[]
    [key: string]: unknown
}

export interface PlotEmbeddedConfig {
    data?: PlotTrace[]
    layout?: PlotLayout
    config?: PlotConfig
}

export type PlotImageFormat = 'png' | 'jpeg' | 'webp' | 'svg'

export interface PlotExportOptions {
    format?: PlotImageFormat
    filename?: string
    width?: number
    height?: number
    scale?: number
}

export type PlotAxisName = 'x' | 'y' | 'x2' | 'y2'

export interface PlotPoint {
    curveNumber: number
    pointNumber: number
    pointIndex: number
    x: PlotDatum
    y: PlotDatum
    traceName?: string
    text?: string
    customdata?: unknown
}

export interface TerraPlotReadyDetail {
    traceCount: number
}

/**
 * Payload for the `terra-plot-relayout` event, containing only the axis fields that changed.
 *
 * `xAxisMin`/`xAxisMax` represent the left/right edges (`xaxis.range[0]`/`[1]`) and
 * `yAxisMin`/`yAxisMax` represent the bottom/top edges (`yaxis.range[0]`/`[1]`), rather than
 * enforcing `min <= max`. On reversed axes (e.g., atmospheric pressure or ocean depth where the
 * larger number sits at the bottom), `yAxisMin` will be greater than `yAxisMax`.
 */
export interface TerraPlotRelayoutDetail {
    xAxisMin?: number | string
    xAxisMax?: number | string
    yAxisMin?: number | string
    yAxisMax?: number | string
    xAutorange?: boolean
    yAutorange?: boolean
}

export interface TerraPlotPointEventDetail {
    points: PlotPoint[]
}

export interface TerraPlotSelectDetail {
    points: PlotPoint[]
    range?: {
        x?: [number | string, number | string]
        y?: [number | string, number | string]
    }
    lassoPoints?: { x: number[]; y: number[] }
}

/**
 * @deprecated Use `PlotTrace` instead. Retained temporarily for legacy consumers
 * (`terra-plot-toolbar`) until the follow-up refactor ticket.
 */
export interface Plot {
    type: string
    mode: string
    name: string
    x: Array<number>
    y: Array<number>
    line: string
}
