import type { TerraPlotReadyDetail } from '../components/plot/plot.types.js'

export type TerraPlotReadyEvent = CustomEvent<TerraPlotReadyDetail>

declare global {
    interface GlobalEventHandlersEventMap {
        'terra-plot-ready': TerraPlotReadyEvent
    }
}
