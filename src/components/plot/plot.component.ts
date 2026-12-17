import type { CSSResultGroup } from 'lit'
import { html } from 'lit'
import { property, query, state } from 'lit/decorators.js'
import { jsonArrayConverter, jsonObjectConverter } from '../../internal/converters.js'
import TerraElement from '../../internal/terra-element.js'
import { watch } from '../../internal/watch.js'
import componentStyles from '../../styles/component.styles.js'
import {
    DEFAULT_PLOT_COLORS,
    DEFAULT_WEBGL_THRESHOLD,
    mergePlotInputs,
    normalizeTraces,
    parseEmbeddedPlotJson,
    parseToolsAttribute,
    resolvePlotConfig,
    resolvePlotLayout,
} from './plot.adapter.js'
import { PlotService } from './plot.service.js'
import styles from './plot.styles.js'
import type {
    PlotAxisName,
    PlotConfig,
    PlotDatum,
    PlotEmbeddedConfig,
    PlotExportOptions,
    PlotLayout,
    PlotToolsInput,
    PlotTrace,
} from './plot.types.js'

/**
 * @summary An interactive data visualization component for time-series, bar charts, and scatter plots backed by a lazy-loaded custom Plotly.js bundle.
 * @documentation https://terra-ui.netlify.app/components/plot
 * @status stable
 * @since 1.0
 *
 * @slot - Optional `<script type="application/json">` element containing `{ data, layout, config }` JSON.
 *
 * @event terra-plot-ready - Emitted once the initial plot render completes.
 * @event terra-plot-relayout - Emitted when the user pans, zooms, or resets the plot axes.
 * @event terra-plot-click - Emitted when a data point is clicked.
 * @event terra-plot-hover - Emitted when hovering over data points.
 * @event terra-plot-select - Emitted when points are selected via box or lasso selection (or cleared).
 *
 * @csspart base - The component's base wrapper containing the rendered Plotly chart.
 * @csspart plot-title - The SVG plot title element (`.gtitle`) when a title is rendered.
 * @csspart x-title - The SVG x-axis title element (`.xtitle`) when an x-axis title is rendered.
 * @csspart y-title - The SVG y-axis title element (`.ytitle`) when a y-axis title is rendered.
 * @csspart modebar - The Plotly modebar container (`.modebar`) when toolbar buttons are shown.
 * @csspart legend - The SVG legend container (`.legend`) when the legend is shown.
 */
export default class TerraPlot extends TerraElement {
    static styles: CSSResultGroup = [componentStyles, styles]

    #embeddedConfig: PlotEmbeddedConfig | null = null
    #hasImperativeTraces = false
    #hasRendered = false
    #lastEmbeddedRaw: string | null = null
    #pendingRender: Promise<void> | null = null
    #plotService: PlotService | null = null
    #resolvedLayoutTitle?: string
    #syncGeneration = 0
    #traceQueue: Promise<void> = Promise.resolve()

    @state()
    private statusMessage = ''

    @query('[part="base"]')
    base!: HTMLElement

    @query('slot')
    private slotEl?: HTMLSlotElement

    /** Array of Plotly trace objects (`scatter`, `scattergl`, or `bar`) to render. Accepts a JSON array string as an attribute or an array property. */
    @property({ converter: jsonArrayConverter<PlotTrace>([], 'data', 'Terra Plot') })
    data: PlotTrace[] = []

    /** Partial Plotly layout configuration merged over any slotted JSON layout. Explicit convenience attributes (`plot-title`, `x-title`, `y-title`, `show-legend`) fill in unset fields only. */
    @property({ converter: jsonObjectConverter<PlotLayout>('layout', 'Terra Plot') })
    layout?: PlotLayout

    /** Partial Plotly config escape hatch merged last over defaults derived from `tools`. */
    @property({ converter: jsonObjectConverter<PlotConfig>('config', 'Terra Plot') })
    config?: PlotConfig

    /** Declarative allow-list of modebar tools (`'all'`, `'none'`, a comma-separated list, or a JSON array of tool names such as `'pan, box-zoom, reset-view, download'`). */
    @property({ converter: { fromAttribute: parseToolsAttribute } })
    tools?: PlotToolsInput

    /** Convenience chart title applied when `layout.title` is not explicitly set. */
    @property({ attribute: 'plot-title' })
    plotTitle?: string

    /** Convenience x-axis title applied when `layout.xaxis.title` is not explicitly set. */
    @property({ attribute: 'x-title' })
    xTitle?: string

    /** Convenience y-axis title applied when `layout.yaxis.title` is not explicitly set. */
    @property({ attribute: 'y-title' })
    yTitle?: string

    /** Controls legend visibility when `layout.showlegend` is not explicitly set. */
    @property({ type: Boolean, attribute: 'show-legend' })
    showLegend?: boolean

    /** Palette of CSS color strings cycled across traces that do not specify an explicit `line.color` or `marker.color`. */
    @property({
        converter: jsonArrayConverter<string>(
            DEFAULT_PLOT_COLORS,
            'colors',
            'Terra Plot'
        ),
    })
    colors: string[] = DEFAULT_PLOT_COLORS

    /** Point-count threshold at which `scatter` traces automatically promote to GPU-accelerated `scattergl` (defaults to `10000`; set to `Infinity` to disable). */
    @property({ type: Number, attribute: 'webgl-threshold' })
    webglThreshold = DEFAULT_WEBGL_THRESHOLD

    /** When true, stretches the plot to fill an explicitly sized parent container instead of maintaining a `16 / 9` aspect ratio. */
    @property({ type: Boolean, reflect: true })
    fill = false

    /** Accessible `aria-label` for the plot figure region. Falls back to `plotTitle`, `layout.title`, or `'Interactive plot'`. */
    @property({ attribute: 'accessible-label' })
    accessibleLabel?: string

    @watch('data', { waitUntilFirstUpdate: true })
    handleDataChange() {
        this.#hasImperativeTraces = false
        void this.#syncPlot()
    }

    @watch(
        [
            'layout',
            'config',
            'tools',
            'plotTitle',
            'xTitle',
            'yTitle',
            'showLegend',
            'colors',
            'webglThreshold',
        ],
        { waitUntilFirstUpdate: true }
    )
    handlePlotPropsChange() {
        void this.#syncPlot()
    }

    attributeChangedCallback(
        name: string,
        oldVal: string | null,
        newVal: string | null
    ): void {
        super.attributeChangedCallback(name, oldVal, newVal)

        // Observe lowercased `plottitle` for backwards compatibility with legacy `plotTitle="..."` consumers.
        if (name === 'plottitle' && this.hasUpdated && oldVal !== newVal) {
            void this.#syncPlot()
        }
    }

    connectedCallback(): void {
        super.connectedCallback()

        if (this.hasUpdated && this.base && !this.#plotService) {
            this.#initPlotService()
            this.#readEmbeddedConfig()
            void this.#syncPlot()
        }
    }

    firstUpdated(): void {
        this.#initPlotService()
        this.#readEmbeddedConfig()
        void this.#syncPlot()
    }

    disconnectedCallback(): void {
        super.disconnectedCallback()
        this.#syncGeneration += 1
        this.#hasRendered = false
        this.#hasImperativeTraces = false
        this.#pendingRender = null
        this.#resolvedLayoutTitle = undefined
        this.#plotService?.destroy()
        this.#plotService = null
    }

    #initPlotService(): void {
        if (this.#plotService || !this.base) {
            return
        }

        this.#plotService = new PlotService(this.base, {
            onReady: detail => this.emit('terra-plot-ready', { detail }),
            onRelayout: detail => this.emit('terra-plot-relayout', { detail }),
            onClick: detail => this.emit('terra-plot-click', { detail }),
            onHover: detail => this.emit('terra-plot-hover', { detail }),
            onSelect: detail => this.emit('terra-plot-select', { detail }),
            onStatus: message => this.#announce(message),
        })
    }

    #handleSlotChange(): void {
        if (this.#readEmbeddedConfig() && this.#plotService) {
            this.#hasImperativeTraces = false
            void this.#syncPlot()
        }
    }

    #readEmbeddedConfig(): boolean {
        const assigned = this.slotEl?.assignedElements({ flatten: true }) ?? []
        const scriptEl =
            assigned.find(
                (el): el is HTMLScriptElement =>
                    el instanceof HTMLScriptElement && el.type === 'application/json'
            ) ?? this.querySelector('script[type="application/json"]')

        const raw = scriptEl?.textContent?.trim() ?? null
        if (raw === this.#lastEmbeddedRaw) {
            return false
        }

        this.#lastEmbeddedRaw = raw
        this.#embeddedConfig = raw ? parseEmbeddedPlotJson(raw) : null
        return true
    }

    async #syncPlot(): Promise<void> {
        if (!this.#plotService || !this.base) {
            return
        }

        const merged = mergePlotInputs(this.#embeddedConfig, {
            data: this.data,
            layout: this.layout,
            config: this.config,
        })

        // Keep imperatively added/removed traces intact when non-data properties (e.g., plotTitle, tools) update.
        if (this.#hasImperativeTraces && this.#hasRendered) {
            await this.#renderWithResolvedConfig(this.getTraces(), merged)
            return
        }

        // Defer loading Plotly until at least one trace is supplied so empty mounts cost 0 bytes.
        if (!this.#hasRendered && (!merged.data || merged.data.length === 0)) {
            return
        }

        const traces = normalizeTraces(merged.data ?? [], {
            colors: this.colors,
            webglThreshold: this.webglThreshold,
        })

        await this.#renderWithResolvedConfig(traces, merged)
    }

    async #renderWithResolvedConfig(
        traces: PlotTrace[],
        merged: PlotEmbeddedConfig
    ): Promise<void> {
        if (!this.#plotService) {
            return
        }

        const layout = resolvePlotLayout(merged.layout, {
            plotTitle: this.plotTitle ?? this.getAttribute('plottitle') ?? undefined,
            xTitle: this.xTitle,
            yTitle: this.yTitle,
            showLegend: this.showLegend,
        })
        const config = resolvePlotConfig(this.tools, merged.config)

        this.#hasRendered = true
        this.#resolvedLayoutTitle =
            typeof layout.title === 'string'
                ? layout.title
                : (layout.title?.text ?? undefined)
        const syncId = ++this.#syncGeneration
        const renderPromise = this.#plotService.update(traces, layout, config)
        this.#pendingRender = renderPromise

        try {
            await renderPromise
        } finally {
            if (this.#pendingRender === renderPromise) {
                this.#pendingRender = null
            }
        }

        if (syncId !== this.#syncGeneration || !this.isConnected) {
            return
        }
    }

    #enqueueTraceOp(op: () => Promise<void>): Promise<void> {
        const next = this.#traceQueue.then(op, op)
        this.#traceQueue = next.catch(() => {})
        return next
    }

    #runSerialized(operation: () => Promise<void>): Promise<void> {
        return this.#enqueueTraceOp(async () => {
            if (!this.base || this.isUpdatePending) {
                await this.updateComplete
            }

            if (this.#pendingRender) {
                await this.#pendingRender
            }

            await operation()
        })
    }

    #getAccessibleLabel(): string {
        const titleFallback =
            this.plotTitle ??
            this.getAttribute('plottitle') ??
            this.#resolvedLayoutTitle

        return this.accessibleLabel || titleFallback || 'Interactive plot'
    }

    #announce(message: string): void {
        if (!message) {
            return
        }

        // Screen readers suppress live-region announcements when text does not change; clear and
        // re-apply on a microtask so repeated identical actions (e.g. Reset View twice) announce.
        if (this.statusMessage === message) {
            this.statusMessage = ''
            queueMicrotask(() => {
                if (this.isConnected) {
                    this.statusMessage = message
                }
            })
            return
        }

        this.statusMessage = message
    }

    /** Appends (or inserts at `index`) a single normalized trace, initializing the plot if empty. */
    async addTrace(trace: PlotTrace, index?: number): Promise<void> {
        await this.addTraces([trace], index !== undefined ? [index] : undefined)
    }

    /** Appends (or inserts at `indices`) normalized traces, serializing concurrent calls and initializing the plot if empty. */
    async addTraces(traces: PlotTrace[], indices?: number[]): Promise<void> {
        await this.#runSerialized(async () => {
            if (!this.#plotService || !this.base || traces.length === 0) {
                return
            }

            const baseOffset = this.getTraces().length
            let normalized: PlotTrace[]
            let alignedIndices: number[] | undefined

            if (indices !== undefined) {
                normalized = []
                alignedIndices = []
                for (let i = 0; i < traces.length; i += 1) {
                    const normalizedItem = normalizeTraces([traces[i]], {
                        colors: this.colors,
                        webglThreshold: this.webglThreshold,
                        colorOffset: baseOffset + i,
                    })

                    if (normalizedItem.length > 0) {
                        normalized.push(normalizedItem[0])
                        if (i < indices.length) {
                            alignedIndices.push(indices[i])
                        }
                    }
                }

                // Fall back to appending if the caller provided fewer indices than surviving traces.
                if (alignedIndices.length !== normalized.length) {
                    alignedIndices = undefined
                }
            } else {
                normalized = normalizeTraces(traces, {
                    colors: this.colors,
                    webglThreshold: this.webglThreshold,
                    colorOffset: baseOffset,
                })
            }

            if (normalized.length === 0) {
                return
            }

            this.#hasImperativeTraces = true

            // First imperative trace on an empty mount must bootstrap Plotly instead of hitting the no-op guard.
            if (!this.#hasRendered) {
                const merged = mergePlotInputs(this.#embeddedConfig, {
                    data: [],
                    layout: this.layout,
                    config: this.config,
                })
                await this.#renderWithResolvedConfig(normalized, merged)
                return
            }

            await this.#plotService.addTraces(normalized, alignedIndices)
        })
    }

    /** Removes the trace at `index` from the rendered plot. */
    async removeTrace(index: number): Promise<void> {
        await this.#runSerialized(async () => {
            if (!this.#plotService) {
                return
            }

            this.#hasImperativeTraces = true
            await this.#plotService.removeTrace(index)
        })
    }

    /** Removes all traces from the rendered plot while retaining layout state. */
    async clearTraces(): Promise<void> {
        await this.#runSerialized(async () => {
            if (!this.#plotService) {
                return
            }

            this.#hasImperativeTraces = true
            await this.#plotService.clearTraces()
        })
    }

    /** Returns the trace at `index`, or `undefined` if out of range or not yet rendered. */
    getTrace(index: number): PlotTrace | undefined {
        return this.#plotService?.getTrace(index)
    }

    /** Returns all currently rendered trace objects. */
    getTraces(): PlotTrace[] {
        return this.#plotService?.getTraces() ?? []
    }

    /** Updates a trace's visibility (`true`, `false`, or `'legendonly'`). */
    async setTraceVisibility(
        index: number,
        visible: boolean | 'legendonly'
    ): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.setTraceVisibility(index, visible)
        })
    }

    /** Applies a partial `Plotly.restyle` update across all traces or the specified `traceIndices`. */
    async restyle(
        update: Record<string, unknown>,
        traceIndices?: number | number[]
    ): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.restyle(update, traceIndices)
        })
    }

    /** Appends streaming `x`/`y` points to `traceIndices`, optionally capping retained history at `maxPoints`. */
    async extendTraces(
        update: { x?: PlotDatum[][]; y?: PlotDatum[][] },
        traceIndices: number[],
        maxPoints?: number
    ): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.extendTraces(update, traceIndices, maxPoints)
        })
    }

    /** Sets the visible `[start, end]` range for an axis (`'x'`, `'y'`, `'x2'`, or `'y2'`). */
    async setAxisRange(
        axis: PlotAxisName,
        range: [PlotDatum, PlotDatum]
    ): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.setAxisRange(axis, range)
        })
    }

    /** Returns the current `[start, end]` range for an axis, or `null` if unavailable. */
    getAxisRange(axis: PlotAxisName): [PlotDatum, PlotDatum] | null {
        return this.#plotService?.getAxisRange(axis) ?? null
    }

    /** Zooms numeric and date axes inward around their current midpoints by `factor`. */
    async zoomIn(factor?: number): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.zoomIn(factor)
        })
    }

    /** Zooms numeric and date axes outward around their current midpoints by `factor`. */
    async zoomOut(factor?: number): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.zoomOut(factor)
        })
    }

    /** Restores axes to their initial configured bounds or autorange. */
    async resetView(): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.resetView()
        })
    }

    /** Rescales all axes to fit the full extent of currently plotted data. */
    async fitToData(): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.fitToData()
        })
    }

    /** Applies a partial `Plotly.relayout` update (e.g., axis bounds or titles). */
    async relayout(update: Record<string, unknown>): Promise<void> {
        await this.#runSerialized(async () => {
            await this.#plotService?.relayout(update)
        })
    }

    /** Forces Plotly to recalculate responsive dimensions for the plot container. */
    refresh(): void {
        this.#plotService?.refresh()
    }

    /** Renders the current plot to an image data URL (`png`, `svg`, `jpeg`, or `webp`). */
    async toImage(options?: PlotExportOptions): Promise<string> {
        return (await this.#plotService?.toImage(options)) ?? ''
    }

    /** Exports the current plot as an image file and triggers a browser download. */
    async downloadImage(options?: PlotExportOptions): Promise<void> {
        await this.#plotService?.downloadImage(options)
    }

    /** Serializes visible traces into an RFC 4180 CSV string. */
    toCsv(): string {
        return this.#plotService?.toCsv() ?? ''
    }

    /** Exports visible traces as a CSV file and triggers a browser download. */
    downloadCsv(filename?: string): void {
        this.#plotService?.downloadCsv(filename)
    }

    render() {
        return html`
            <div part="base" role="figure" aria-label=${this.#getAccessibleLabel()}></div>
            <div
                class="visually-hidden"
                role="status"
                aria-live="polite"
                aria-atomic="true"
            >
                ${this.statusMessage}
            </div>
            <slot hidden @slotchange=${this.#handleSlotChange}></slot>
        `
    }
}
