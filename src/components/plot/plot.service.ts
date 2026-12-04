import type * as PlotlyTypes from 'plotly.js-dist-min'
import { isResizeObserverSupported } from '../../utilities/feature.js'
import { extractRelayoutDetail } from './plot.adapter.js'
import type {
    PlotAxisName,
    PlotConfig,
    PlotDatum,
    PlotExportOptions,
    PlotLayout,
    PlotPoint,
    PlotTrace,
    TerraPlotPointEventDetail,
    TerraPlotReadyDetail,
    TerraPlotRelayoutDetail,
    TerraPlotSelectDetail,
} from './plot.types.js'

type PlotlyModule = typeof PlotlyTypes

interface RawPlotlyPoint {
    curveNumber: number
    pointNumber: number
    pointIndex?: number
    x: PlotDatum
    y: PlotDatum
    data?: { name?: string }
    text?: string
    customdata?: unknown
}

interface RawPlotlySelectEvent {
    points?: RawPlotlyPoint[]
    range?: TerraPlotSelectDetail['range']
    lassoPoints?: TerraPlotSelectDetail['lassoPoints']
}

interface PlotlyEventEmitter {
    on?: (event: string, handler: (payload?: any) => void) => void
    removeListener?: (event: string, handler: (payload?: any) => void) => void
}

/**
 * Callbacks invoked by `PlotService` in response to lifecycle and user interactions.
 * Keeps Plotly event plumbing inside the service while letting the host component emit
 * `terra-plot-*` custom events.
 */
export interface PlotServiceCallbacks {
    onReady?: (detail: TerraPlotReadyDetail) => void
    onRelayout?: (detail: TerraPlotRelayoutDetail) => void
    onClick?: (detail: TerraPlotPointEventDetail) => void
    onHover?: (detail: TerraPlotPointEventDetail) => void
    onSelect?: (detail: TerraPlotSelectDetail) => void
}

let plotlyPromise: Promise<PlotlyModule> | null = null
let plotlyLoaded = false

/**
 * Returns whether the custom Plotly bundle has finished loading into memory.
 * Useful for verifying lazy loading without inspecting private service state.
 */
export function isPlotlyLoaded(): boolean {
    return plotlyLoaded
}

/**
 * Encapsulates Plotly.js lazy loading, rendering lifecycle, ResizeObserver handling,
 * event normalization, and imperative trace/view/export operations for a single container.
 */
export class PlotService {
    #callbacks: PlotServiceCallbacks
    #container: HTMLElement
    #isDestroyed = false
    #isInitialized = false
    #listenersAttached = false
    #plotly: PlotlyModule | null = null
    #resizeObserver: ResizeObserver | null = null

    #handleRelayout = (event: Record<string, unknown> = {}) => {
        const detail = extractRelayoutDetail(event)

        if (detail) {
            this.#callbacks.onRelayout?.(detail)
        }
    }

    #handleClick = (event?: { points?: RawPlotlyPoint[] }) => {
        const points = this.#normalizePoints(event?.points ?? [])
        this.#callbacks.onClick?.({ points })
    }

    #handleHover = (event?: { points?: RawPlotlyPoint[] }) => {
        const points = this.#normalizePoints(event?.points ?? [])
        this.#callbacks.onHover?.({ points })
    }

    #handleSelected = (event?: RawPlotlySelectEvent) => {
        if (!event) {
            this.#callbacks.onSelect?.({ points: [] })
            return
        }

        const detail: TerraPlotSelectDetail = {
            points: this.#normalizePoints(event.points ?? []),
        }

        if (event.range !== undefined) {
            detail.range = event.range
        }

        if (event.lassoPoints !== undefined) {
            detail.lassoPoints = event.lassoPoints
        }

        this.#callbacks.onSelect?.(detail)
    }

    constructor(container: HTMLElement, callbacks: PlotServiceCallbacks = {}) {
        this.#container = container
        this.#callbacks = callbacks
    }

    // -------------------------------------------------------------------------
    // Block 1: Lifecycle & Lazy Loading
    // -------------------------------------------------------------------------

    /**
     * Dynamically imports `./vendor/plotly-terra.min.js` once per page and caches the
     * in-flight Promise so concurrent `<terra-plot>` instances share a single load.
     */
    async #loadPlotly(): Promise<PlotlyModule> {
        if (!plotlyPromise) {
            plotlyPromise = import('./vendor/plotly-terra.min.js').then(module => {
                const modRecord = module as {
                    default?: PlotlyModule
                } & Partial<PlotlyModule>
                const globalPlotly = (
                    globalThis as unknown as { Plotly?: PlotlyModule }
                ).Plotly
                let resolved: PlotlyModule | undefined

                if (typeof modRecord.default?.react === 'function') {
                    resolved = modRecord.default
                } else if (typeof modRecord.react === 'function') {
                    resolved = modRecord as PlotlyModule
                } else if (typeof globalPlotly?.react === 'function') {
                    resolved = globalPlotly
                }

                if (!resolved) {
                    throw new Error(
                        'Failed to resolve Plotly module from custom bundle'
                    )
                }

                plotlyLoaded = true

                return resolved
            })
        }

        try {
            const plotly = await plotlyPromise
            this.#plotly = plotly

            return plotly
        } catch (error) {
            // clears the poisoned cache
            plotlyPromise = null

            throw error
        }
    }

    /**
     * Performs the initial plot render (or delegates to `update()` if already initialized).
     */
    async render(
        traces: PlotTrace[],
        layout?: PlotLayout,
        config?: PlotConfig
    ): Promise<void> {
        if (this.#isDestroyed) {
            return
        }

        // already-initialized module means we should update the rendered plot, not render a new one
        if (this.#isInitialized) {
            return this.update(traces, layout, config)
        }

        const plotly = await this.#loadPlotly()

        // handles when destroy is called during chunk loading
        if (this.#isDestroyed) {
            return
        }

        const graphContainer = this
            .#container as unknown as PlotlyTypes.PlotlyHTMLElement

        await plotly.react(
            graphContainer,
            traces as unknown as PlotlyTypes.Data[],
            layout as Partial<PlotlyTypes.Layout>,
            config as Partial<PlotlyTypes.Config>
        )

        // handles when destroy is called during plot paint
        if (this.#isDestroyed) {
            plotly.purge(graphContainer)

            return
        }

        this.#isInitialized = true
        this.#attachEventListeners()
        this.#setupResizeObserver()
        this.#callbacks.onReady?.({ traceCount: traces.length })
    }

    /**
     * Updates an already-initialized plot in place via `Plotly.react`, or delegates to
     * `render()` on first call.
     */
    async update(
        traces: PlotTrace[],
        layout?: PlotLayout,
        config?: PlotConfig
    ): Promise<void> {
        if (this.#isDestroyed) {
            return
        }
        if (!this.#isInitialized || !this.#plotly) {
            return this.render(traces, layout, config)
        }

        await this.#plotly.react(
            this.#container,
            traces as unknown as PlotlyTypes.Data[],
            layout as Partial<PlotlyTypes.Layout>,
            config as Partial<PlotlyTypes.Config>
        )
    }

    /**
     * Observes container resizes and invokes `Plotly.Plots.resize` when dimensions are positive.
     */
    #setupResizeObserver(): void {
        if (!isResizeObserverSupported() || this.#resizeObserver) {
            return
        }

        this.#resizeObserver = new ResizeObserver(entries => {
            if (!this.#isInitialized || this.#isDestroyed || !this.#plotly) {
                return
            }

            const [firstEntry] = entries
            const { width, height } =
                firstEntry?.contentRect ?? this.#container.getBoundingClientRect()

            if (width > 0 && height > 0) {
                this.#plotly?.Plots.resize(this.#container)
            }
        })

        this.#resizeObserver.observe(this.#container)
    }

    /**
     * Tears down listeners, disconnects `ResizeObserver`, and purges Plotly DOM/WebGL state.
     * Safe to call multiple times or before `render()` finishes.
     */
    destroy(): void {
        // guard mid-render destroys
        if (this.#isDestroyed) {
            return
        }

        this.#isDestroyed = true

        this.#resizeObserver?.disconnect()
        this.#resizeObserver = null

        this.#detachEventListeners()

        if (this.#plotly && this.#isInitialized) {
            this.#plotly.purge(this.#container)
            this.#isInitialized = false
        }
    }

    // -------------------------------------------------------------------------
    // Block 2: Events
    // -------------------------------------------------------------------------

    /**
     * Subscribes once to Plotly's EventEmitter-style hooks on `this.#container`.
     */
    #attachEventListeners(): void {
        if (this.#listenersAttached) {
            return
        }

        const emitter = this.#container as unknown as PlotlyEventEmitter
        emitter.on?.('plotly_relayout', this.#handleRelayout)
        emitter.on?.('plotly_click', this.#handleClick)
        emitter.on?.('plotly_hover', this.#handleHover)
        emitter.on?.('plotly_selected', this.#handleSelected)
        this.#listenersAttached = true
    }

    /**
     * Removes Plotly event listeners from `this.#container` when tearing down.
     */
    #detachEventListeners(): void {
        if (!this.#listenersAttached) {
            return
        }

        const emitter = this.#container as unknown as PlotlyEventEmitter
        emitter.removeListener?.('plotly_relayout', this.#handleRelayout)
        emitter.removeListener?.('plotly_click', this.#handleClick)
        emitter.removeListener?.('plotly_hover', this.#handleHover)
        emitter.removeListener?.('plotly_selected', this.#handleSelected)
        this.#listenersAttached = false
    }

    /**
     * Maps Plotly's raw click/hover/select point objects into Terra's `PlotPoint` contract.
     */
    #normalizePoints(rawPoints: readonly RawPlotlyPoint[]): PlotPoint[] {
        return rawPoints.map(point => {
            const { curveNumber, customdata, pointNumber, text, data, x, y } = point

            return {
                curveNumber,
                ...(customdata !== undefined && { customdata }),
                pointIndex: point.pointIndex ?? point.pointNumber,
                pointNumber,
                ...(text && { text }),
                ...(data?.name && { traceName: data.name }),
                x,
                y,
            }
        })
    }

    // -------------------------------------------------------------------------
    // Block 3: Imperative Trace & View Methods
    // -------------------------------------------------------------------------

    /**
     * Appends a single trace (or inserts at `index`) via `Plotly.addTraces`.
     */
    async addTrace(_trace: PlotTrace, _index?: number): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Appends multiple traces (optionally at `indices`) via `Plotly.addTraces`.
     */
    async addTraces(_traces: PlotTrace[], _indices?: number[]): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Removes the trace at `index` via `Plotly.deleteTraces`.
     */
    async removeTrace(_index: number): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Removes all traces from the plot via `Plotly.deleteTraces`.
     */
    async clearTraces(): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Returns the live trace at `index` (from `container.data`), or `undefined`.
     */
    getTrace(_index: number): PlotTrace | undefined {
        throw new Error('Not implemented')
    }

    /**
     * Returns all live traces currently rendered in the container (or `[]` if uninitialized).
     */
    getTraces(): PlotTrace[] {
        throw new Error('Not implemented')
    }

    /**
     * Toggles a single trace's visibility (`true`, `false`, or `'legendonly'`) via `restyle`.
     */
    async setTraceVisibility(
        _index: number,
        _visible: boolean | 'legendonly'
    ): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Updates trace styling/data properties in place via `Plotly.restyle`.
     */
    async restyle(
        _update: Record<string, unknown>,
        _traceIndices?: number | number[]
    ): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Streams additional points onto existing traces via `Plotly.extendTraces`.
     */
    async extendTraces(
        _update: { x?: PlotDatum[][]; y?: PlotDatum[][] },
        _traceIndices: number[],
        _maxPoints?: number
    ): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Sets an explicit `[start, end]` range on `axis` via `Plotly.relayout`.
     *
     * Scratch notes:
     * - Map `'x' -> 'xaxis'`, `'y' -> 'yaxis'`, `'x2' -> 'xaxis2'`, `'y2' -> 'yaxis2'`.
     * - Call `relayout({ [`${plotlyAxis}.range`]: range, [`${plotlyAxis}.autorange`]: false })`.
     */
    async setAxisRange(
        _axis: PlotAxisName,
        _range: [PlotDatum, PlotDatum]
    ): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Reads the resolved `[start, end]` range for `axis` from `_fullLayout`, or `null`.
     */
    getAxisRange(_axis: PlotAxisName): [PlotDatum, PlotDatum] | null {
        throw new Error('Not implemented')
    }

    /**
     * Zooms in around the current x/y axis centers by `factor` (default `0.5`).
     */
    async zoomIn(_factor?: number): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Zooms out around the current x/y axis centers by `factor` (default `2`).
     */
    async zoomOut(_factor?: number): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Resets x and y axes back to autorange (`xaxis.autorange: true`, `yaxis.autorange: true`).
     */
    async resetView(): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Fits axes to the rendered data (alias for autorange reset).
     */
    async fitToData(): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Applies partial layout updates in place via `Plotly.relayout`.
     */
    async relayout(_update: Record<string, unknown>): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Forces Plotly to recompute container dimensions via `Plotly.Plots.resize`.
     */
    refresh(): void {
        throw new Error('Not implemented')
    }

    // -------------------------------------------------------------------------
    // Block 4: Export Operations
    // -------------------------------------------------------------------------

    /**
     * Renders the current plot to a data URL string via `Plotly.toImage`.
     */
    async toImage(_options?: PlotExportOptions): Promise<string> {
        throw new Error('Not implemented')
    }

    /**
     * Triggers a browser download of the current plot image via `Plotly.downloadImage`.
     */
    async downloadImage(_options?: PlotExportOptions): Promise<void> {
        throw new Error('Not implemented')
    }

    /**
     * Serializes visible trace x/y series into a CSV string with escaped headers/cells.
     */
    toCsv(): string {
        throw new Error('Not implemented')
    }

    /**
     * Triggers a browser download of `toCsv()` as a `.csv` file.
     */
    downloadCsv(_filename?: string): void {
        throw new Error('Not implemented')
    }
}
