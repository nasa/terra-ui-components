import type { TerraPlotRelayoutDetail } from '../components/plot/plot.types.js'

export type TerraPlotRelayoutEvent = CustomEvent<TerraPlotRelayoutDetail>

declare global {
    interface GlobalEventHandlersEventMap {
        'terra-plot-relayout': TerraPlotRelayoutEvent
    }
}
