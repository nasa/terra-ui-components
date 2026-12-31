import type { TerraPlotPointEventDetail } from '../components/plot/plot.types.js'

export type TerraPlotHoverEvent = CustomEvent<TerraPlotPointEventDetail>

declare global {
    interface GlobalEventHandlersEventMap {
        'terra-plot-hover': TerraPlotHoverEvent
    }
}
