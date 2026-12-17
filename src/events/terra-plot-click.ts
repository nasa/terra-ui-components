import type { TerraPlotPointEventDetail } from '../components/plot/plot.types.js'

export type TerraPlotClickEvent = CustomEvent<TerraPlotPointEventDetail>

declare global {
    interface GlobalEventHandlersEventMap {
        'terra-plot-click': TerraPlotClickEvent
    }
}
