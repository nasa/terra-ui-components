import type { ComplexAttributeConverter, CSSResultGroup } from 'lit'
import { html } from 'lit'
import { property, query, state } from 'lit/decorators.js'
import TerraElement from '../../internal/terra-element.js'
import { watch } from '../../internal/watch.js'
import componentStyles from '../../styles/component.styles.js'
import { isPlainObject } from '../../utilities/object.js'
import {
    DEFAULT_PLOT_COLORS,
    DEFAULT_WEBGL_THRESHOLD,
    mergePlotInputs,
    normalizeTraces,
    parseEmbeddedPlotJson,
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
    PlotTool,
    PlotToolsInput,
    PlotTrace,
} from './plot.types.js'

function jsonArrayConverter<T>(
    fallback: T[],
    label: string
): ComplexAttributeConverter<T[]> {
    return {
        fromAttribute(value: string | null): T[] {
            if (!value) {
                return fallback
            }

            try {
                const parsed = JSON.parse(value)
                if (Array.isArray(parsed)) {
                    return parsed as T[]
                }

                console.warn(
                    `Terra Plot expected a JSON array for "${label}", received ${typeof parsed}.`
                )
            } catch (error) {
                console.warn(
                    `Terra Plot failed to parse "${label}" JSON attribute: ${error instanceof Error ? error.message : String(error)}`
                )
            }

            return fallback
        },
    }
}

function jsonObjectConverter<T extends object>(
    label: string
): ComplexAttributeConverter<T | undefined> {
    return {
        fromAttribute(value: string | null): T | undefined {
            if (!value) {
                return undefined
            }

            try {
                const parsed = JSON.parse(value)
                if (isPlainObject(parsed)) {
                    return parsed as T
                }

                console.warn(
                    `Terra Plot expected a JSON object for "${label}", received ${Array.isArray(parsed) ? 'array' : typeof parsed}.`
                )
            } catch (error) {
                console.warn(
                    `Terra Plot failed to parse "${label}" JSON attribute: ${error instanceof Error ? error.message : String(error)}`
                )
            }

            return undefined
        },
    }
}

const toolsConverter: ComplexAttributeConverter<PlotToolsInput | undefined> = {
    fromAttribute(value: string | null): PlotToolsInput | undefined {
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
    },
}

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

    @property({ converter: jsonArrayConverter<PlotTrace>([], 'data') })
    data: PlotTrace[] = []

    @property({ converter: jsonObjectConverter<PlotLayout>('layout') })
    layout?: PlotLayout

    @property({ converter: jsonObjectConverter<PlotConfig>('config') })
    config?: PlotConfig

    @property({ converter: toolsConverter })
    tools?: PlotToolsInput

    @property({ attribute: 'plot-title' })
    plotTitle?: string

    @property({ attribute: 'x-title' })
    xTitle?: string

    @property({ attribute: 'y-title' })
    yTitle?: string

    @property({ type: Boolean, attribute: 'show-legend' })
    showLegend?: boolean

    @property({
        converter: jsonArrayConverter<string>(DEFAULT_PLOT_COLORS, 'colors'),
    })
    colors: string[] = DEFAULT_PLOT_COLORS

    @property({ type: Number, attribute: 'webgl-threshold' })
    webglThreshold = DEFAULT_WEBGL_THRESHOLD

    @property({ type: Boolean, reflect: true })
    fill = false

    @property({ attribute: 'accessible-label' })
    accessibleLabel?: string

    @watch(
        [
            'data',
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

    firstUpdated(): void {
        this.#plotService = new PlotService(this.base, {
            onReady: detail => this.emit('terra-plot-ready', { detail }),
            onRelayout: detail => this.emit('terra-plot-relayout', { detail }),
            onClick: detail => this.emit('terra-plot-click', { detail }),
            onHover: detail => this.emit('terra-plot-hover', { detail }),
            onSelect: detail => this.emit('terra-plot-select', { detail }),
            onStatus: message => this.#announce(message),
        })

        this.#readEmbeddedConfig()
        void this.#syncPlot()
    }

    disconnectedCallback(): void {
        super.disconnectedCallback()
        this.#plotService?.destroy()
        this.#plotService = null
    }

    #handleSlotChange(): void {
        if (this.#readEmbeddedConfig() && this.#plotService) {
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

    async addTrace(trace: PlotTrace, index?: number): Promise<void> {
        await this.addTraces([trace], index !== undefined ? [index] : undefined)
    }

    async addTraces(traces: PlotTrace[], indices?: number[]): Promise<void> {
        await this.#enqueueTraceOp(async () => {
            if (!this.base) {
                await this.updateComplete
            }

            if (this.#pendingRender) {
                await this.#pendingRender
            }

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

    async removeTrace(index: number): Promise<void> {
        await this.#plotService?.removeTrace(index)
    }

    async clearTraces(): Promise<void> {
        await this.#plotService?.clearTraces()
    }

    getTrace(index: number): PlotTrace | undefined {
        return this.#plotService?.getTrace(index)
    }

    getTraces(): PlotTrace[] {
        return this.#plotService?.getTraces() ?? []
    }

    async setTraceVisibility(
        index: number,
        visible: boolean | 'legendonly'
    ): Promise<void> {
        await this.#plotService?.setTraceVisibility(index, visible)
    }

    async restyle(
        update: Record<string, unknown>,
        traceIndices?: number | number[]
    ): Promise<void> {
        await this.#plotService?.restyle(update, traceIndices)
    }

    async extendTraces(
        update: { x?: PlotDatum[][]; y?: PlotDatum[][] },
        traceIndices: number[],
        maxPoints?: number
    ): Promise<void> {
        await this.#plotService?.extendTraces(update, traceIndices, maxPoints)
    }

    async setAxisRange(
        axis: PlotAxisName,
        range: [PlotDatum, PlotDatum]
    ): Promise<void> {
        await this.#plotService?.setAxisRange(axis, range)
    }

    getAxisRange(axis: PlotAxisName): [PlotDatum, PlotDatum] | null {
        return this.#plotService?.getAxisRange(axis) ?? null
    }

    async zoomIn(factor?: number): Promise<void> {
        await this.#plotService?.zoomIn(factor)
    }

    async zoomOut(factor?: number): Promise<void> {
        await this.#plotService?.zoomOut(factor)
    }

    async resetView(): Promise<void> {
        await this.#plotService?.resetView()
    }

    async fitToData(): Promise<void> {
        await this.#plotService?.fitToData()
    }

    async relayout(update: Record<string, unknown>): Promise<void> {
        await this.#plotService?.relayout(update)
    }

    refresh(): void {
        this.#plotService?.refresh()
    }

    async toImage(options?: PlotExportOptions): Promise<string> {
        return (await this.#plotService?.toImage(options)) ?? ''
    }

    async downloadImage(options?: PlotExportOptions): Promise<void> {
        await this.#plotService?.downloadImage(options)
    }

    toCsv(): string {
        return this.#plotService?.toCsv() ?? ''
    }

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
