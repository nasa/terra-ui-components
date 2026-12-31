import type { TerraPlotSelectDetail } from '../components/plot/plot.types.js'

export type TerraPlotSelectEvent = CustomEvent<TerraPlotSelectDetail>

declare global {
    interface GlobalEventHandlersEventMap {
        'terra-plot-select': TerraPlotSelectEvent
    }
}
