import TerraPlot from './plot.component.js'

export * from './plot.component.js'
export type {
    PlotAxis,
    PlotAxisName,
    PlotAxisTitle,
    PlotConfig,
    PlotDatum,
    PlotEmbeddedConfig,
    PlotExportOptions,
    PlotImageFormat,
    PlotLayout,
    PlotLineStyle,
    PlotMarkerStyle,
    PlotPoint,
    PlotTool,
    PlotToolsInput,
    PlotTrace,
    PlotTraceMode,
    PlotTraceType,
    TerraPlotPointEventDetail,
    TerraPlotReadyDetail,
    TerraPlotRelayoutDetail,
    TerraPlotSelectDetail,
} from './plot.types.js'
export default TerraPlot

TerraPlot.define('terra-plot')

declare global {
    interface HTMLElementTagNameMap {
        'terra-plot': TerraPlot
    }
}
