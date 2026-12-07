import type * as PlotlyTypes from 'plotly.js-dist-min'
import { downloadCsvFile, escapeCsvCell, serializeCsv } from '../../utilities/csv.js'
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

interface PlotlyGraphContainer extends HTMLElement {
    data?: PlotTrace[]
    _fullLayout?: Record<string, { range?: [PlotDatum, PlotDatum] }>
}

const AXIS_MAP: Record<PlotAxisName, string> = {
    x: 'xaxis',
    y: 'yaxis',
    x2: 'xaxis2',
    y2: 'yaxis2',
}

interface ParsedDateValue {
    ms: number
    isNaive: boolean
}

function parseDateValue(value: PlotDatum): ParsedDateValue | null {
    if (value instanceof Date) {
        return Number.isNaN(value.getTime())
            ? null
            : { ms: value.getTime(), isNaive: false }
    }

    if (typeof value === 'string') {
        // Plotly stores naive date-axis bounds in `_fullLayout` as space-separated local/naive
        // strings (`YYYY-MM-DD HH:MM:SS`). Parse naive strings as UTC so `Date.parse` (and WebKit)
        // neither reject the space separator nor shift bounds by the browser's local timezone.
        const hasTimezone = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(value)

        if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
            const ms = Date.parse(`${value}T00:00:00Z`)
            return Number.isNaN(ms) ? null : { ms, isNaive: true }
        }

        if (/^\d{4}-\d{2}-\d{2}[ T]/.test(value)) {
            const iso = value.replace(' ', 'T')
            const ms = Date.parse(hasTimezone ? iso : `${iso}Z`)
            return Number.isNaN(ms) ? null : { ms, isNaive: !hasTimezone }
        }

        const ms = Date.parse(value)
        return Number.isNaN(ms) ? null : { ms, isNaive: false }
    }

    return null
}

function formatScaledDate(ms: number, isNaive: boolean): string {
    const iso = new Date(ms).toISOString()

    // Format naive inputs back to space-separated UTC without 'Z' so Plotly interprets the zoomed
    // bounds in the same naive frame instead of drifting by the user's local offset on each zoom.
    if (isNaive) {
        return iso.replace('T', ' ').replace(/Z$/, '')
    }

    return iso
}

/**
 * Scales `[start, end]` around its midpoint while keeping the sign of `end - start`,
 * so reversed axes (e.g., pressure or ocean depth) stay inverted across zoom calls.
 */
function scaleAxisRange(
    range: [PlotDatum, PlotDatum],
    factor: number
): [PlotDatum, PlotDatum] | null {
    const [start, end] = range

    if (typeof start === 'number' && typeof end === 'number') {
        const center = (start + end) / 2
        const halfSpan = ((end - start) / 2) * factor
        return [center - halfSpan, center + halfSpan]
    }

    const startDate = parseDateValue(start)
    const endDate = parseDateValue(end)

    if (startDate !== null && endDate !== null) {
        const center = (startDate.ms + endDate.ms) / 2
        const halfSpan = ((endDate.ms - startDate.ms) / 2) * factor
        const isNaive = startDate.isNaive && endDate.isNaive
        return [
            formatScaledDate(center - halfSpan, isNaive),
            formatScaledDate(center + halfSpan, isNaive),
        ]
    }

    return null
}

/**
 * Returns true when all visible traces share identical formatted x-values so CSV
 * export can emit one shared `x` column instead of repeating per-trace `(x)/(y)` pairs.
 */
function haveSharedX(traces: PlotTrace[]): boolean {
    if (traces.length <= 1) {
        return true
    }

    const refX = traces[0].x ?? []
    return traces.every(trace => {
        const currentX = trace.x ?? []
        if (currentX.length !== refX.length) {
            return false
        }

        return currentX.every(
            (val, index) => escapeCsvCell(val) === escapeCsvCell(refX[index])
        )
    })
}

// Scope `aria-pressed` to persistent mode toggles (`dragmode`, `hovermode`, `data-toggle`);
// one-shot actions (zoom, reset, download) stay unpressed and announce via `onStatus` instead.
const TOGGLE_ATTRS = new Set(['dragmode', 'hovermode'])

const PART_SELECTORS = [
    ['.gtitle', 'plot-title'],
    ['.xtitle', 'x-title'],
    ['.ytitle', 'y-title'],
    ['.modebar', 'modebar'],
    ['.legend', 'legend'],
] as const

const ACTION_ANNOUNCEMENTS: Record<string, string> = {
    'zoom:in': 'Zoomed in',
    'zoom:out': 'Zoomed out',
    'zoom:auto': 'Plot scaled to data',
    'zoom:reset': 'Plot view reset',
}

function isToggleButton(button: HTMLButtonElement): boolean {
    const dataAttr = button.getAttribute('data-attr') ?? ''
    return TOGGLE_ATTRS.has(dataAttr) || button.getAttribute('data-toggle') === 'true'
}

function syncPressedStates(buttons: readonly HTMLButtonElement[]): void {
    for (const button of buttons) {
        if (isToggleButton(button)) {
            button.setAttribute(
                'aria-pressed',
                button.classList.contains('active') ? 'true' : 'false'
            )
        }
    }
}

function getActionAnnouncement(button: HTMLButtonElement): string | null {
    if (isToggleButton(button)) {
        return null
    }

    const attr = button.getAttribute('data-attr')
    const val = button.getAttribute('data-val')
    if (attr && val) {
        const mapped = ACTION_ANNOUNCEMENTS[`${attr}:${val}`]
        if (mapped) {
            return mapped
        }
    }

    const label =
        button.getAttribute('aria-label') ?? button.getAttribute('data-title')
    return label ? `${label} activated` : null
}

/**
 * Roving-tabindex fallback for browsers lacking native `focusgroup` (Firefox/Safari).
 * Keeps the `.modebar` as a single Tab stop and mirrors `focusgroup="toolbar wrap"`,
 * including RTL horizontal reversal and vertical orientation.
 */
function installRovingTabindex(
    modebar: HTMLElement,
    buttons: readonly HTMLButtonElement[]
): () => void {
    const activeIndex = Math.max(
        0,
        buttons.findIndex(button => button.tabIndex === 0)
    )
    const setActiveButton = (target: HTMLButtonElement) => {
        for (const button of buttons) {
            button.tabIndex = button === target ? 0 : -1
        }
    }

    setActiveButton(buttons[activeIndex])

    const handleFocusIn = (event: FocusEvent) => {
        const target = (event.target as Element | null)?.closest<HTMLButtonElement>(
            '.modebar-btn'
        )
        if (target && buttons.includes(target)) {
            setActiveButton(target)
        }
    }

    const handleKeyDown = (event: KeyboardEvent) => {
        const target = (event.target as Element | null)?.closest<HTMLButtonElement>(
            '.modebar-btn'
        )
        const currentIndex = target ? buttons.indexOf(target) : -1
        if (currentIndex === -1) {
            return
        }

        const vertical = modebar.getAttribute('aria-orientation') === 'vertical'
        const rtl = getComputedStyle(modebar).direction === 'rtl'
        const steps: Record<string, number> = vertical
            ? { ArrowDown: 1, ArrowUp: -1 }
            : { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1 }

        let nextIndex: number | null = null
        if (event.key in steps) {
            nextIndex =
                (currentIndex + steps[event.key] + buttons.length) % buttons.length
        } else if (event.key === 'Home') {
            nextIndex = 0
        } else if (event.key === 'End') {
            nextIndex = buttons.length - 1
        }

        if (nextIndex === null) {
            return
        }

        event.preventDefault()
        setActiveButton(buttons[nextIndex])
        buttons[nextIndex].focus()
    }

    modebar.addEventListener('focusin', handleFocusIn)
    modebar.addEventListener('keydown', handleKeyDown)

    return () => {
        modebar.removeEventListener('focusin', handleFocusIn)
        modebar.removeEventListener('keydown', handleKeyDown)
    }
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
    onStatus?: (message: string) => void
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
    #cleanupModebar: (() => void) | null = null
    #container: HTMLElement
    #isDestroyed = false
    #isInitialized = false
    #hasListeners = false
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

    get #activePlotly(): PlotlyModule | null {
        if (!this.#isInitialized || this.#isDestroyed || !this.#plotly) {
            return null
        }

        return this.#plotly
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
        this.#syncParts()
        this.#syncModebarAccessibility()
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

        if (!this.#isDestroyed) {
            this.#syncParts()
            this.#syncModebarAccessibility()
        }
    }

    /**
     * Re-applies `part` tokens onto Plotly-managed SVG/modebar nodes after `render()`,
     * `update()`, or `relayout()` since Plotly recreates those nodes on layout mutations.
     */
    #syncParts(): void {
        for (const [selector, partName] of PART_SELECTORS) {
            this.#container.querySelector(selector)?.part.add(partName)
        }
    }

    /**
     * Enriches Plotly's recreated `.modebar` with `role="toolbar"`, `focusgroup` (plus
     * roving-tabindex fallback), `aria-hidden` icons, `aria-pressed` toggles, and status
     * callbacks for one-shot buttons, tearing down prior listeners on each re-sync.
     */
    #syncModebarAccessibility(): void {
        this.#cleanupModebar?.()
        this.#cleanupModebar = null

        const modebar = this.#container.querySelector<HTMLElement>('.modebar')
        if (!modebar) {
            return
        }

        const isVertical = modebar.classList.contains('vertical')
        modebar.setAttribute('role', 'toolbar')
        if (!modebar.hasAttribute('aria-label')) {
            modebar.setAttribute('aria-label', 'Plot controls')
        }
        if (isVertical) {
            modebar.setAttribute('aria-orientation', 'vertical')
        } else {
            modebar.removeAttribute('aria-orientation')
        }
        modebar.setAttribute(
            'focusgroup',
            isVertical ? 'toolbar wrap block' : 'toolbar wrap'
        )

        for (const group of modebar.querySelectorAll<HTMLElement>('.modebar-group')) {
            group.setAttribute('role', 'group')
        }

        const buttons = Array.from(
            modebar.querySelectorAll<HTMLButtonElement>('.modebar-btn')
        )
        if (buttons.length === 0) {
            return
        }

        for (const button of buttons) {
            for (const svg of button.querySelectorAll('svg')) {
                svg.setAttribute('aria-hidden', 'true')
                svg.setAttribute('focusable', 'false')
            }
        }

        syncPressedStates(buttons)

        const cleanups: Array<() => void> = []

        const handleClick = (event: Event) => {
            const target = (
                event.target as Element | null
            )?.closest<HTMLButtonElement>('.modebar-btn')
            if (!target || !modebar.contains(target)) {
                return
            }

            syncPressedStates(buttons)
            const announcement = getActionAnnouncement(target)
            if (announcement) {
                this.#callbacks.onStatus?.(announcement)
            }
        }
        modebar.addEventListener('click', handleClick)
        cleanups.push(() => modebar.removeEventListener('click', handleClick))

        if (!('focusGroup' in HTMLElement.prototype)) {
            cleanups.push(installRovingTabindex(modebar, buttons))
        }

        this.#cleanupModebar = () => {
            for (const cleanup of cleanups) {
                cleanup()
            }
        }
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

        this.#cleanupModebar?.()
        this.#cleanupModebar = null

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
        if (this.#hasListeners) {
            return
        }

        const emitter = this.#container as unknown as PlotlyEventEmitter
        emitter.on?.('plotly_relayout', this.#handleRelayout)
        emitter.on?.('plotly_click', this.#handleClick)
        emitter.on?.('plotly_hover', this.#handleHover)
        emitter.on?.('plotly_selected', this.#handleSelected)
        this.#hasListeners = true
    }

    /**
     * Removes Plotly event listeners from `this.#container` when tearing down.
     */
    #detachEventListeners(): void {
        if (!this.#hasListeners) {
            return
        }

        const emitter = this.#container as unknown as PlotlyEventEmitter
        emitter.removeListener?.('plotly_relayout', this.#handleRelayout)
        emitter.removeListener?.('plotly_click', this.#handleClick)
        emitter.removeListener?.('plotly_hover', this.#handleHover)
        emitter.removeListener?.('plotly_selected', this.#handleSelected)
        this.#hasListeners = false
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
    async addTrace(trace: PlotTrace, index?: number): Promise<void> {
        const indices = index !== undefined ? [index] : undefined
        await this.addTraces([trace], indices)
    }

    /**
     * Appends multiple traces (optionally at `indices`) via `Plotly.addTraces`.
     */
    async addTraces(traces: PlotTrace[], indices?: number[]): Promise<void> {
        const plotly = this.#activePlotly
        if (!plotly) {
            return
        }

        const plotlyData = traces as unknown as PlotlyTypes.Data[]
        if (indices !== undefined) {
            await plotly.addTraces(this.#container, plotlyData, indices)

            return
        }

        await plotly.addTraces(this.#container, plotlyData)
    }

    /**
     * Removes the trace at `index` via `Plotly.deleteTraces`.
     */
    async removeTrace(index: number): Promise<void> {
        const plotly = this.#activePlotly
        if (!plotly) {
            return
        }

        const traceCount = this.getTraces().length
        if (index < 0 || index >= traceCount) {
            return
        }

        await plotly.deleteTraces(this.#container, index)
    }

    /**
     * Removes all traces from the plot via `Plotly.deleteTraces`.
     */
    async clearTraces(): Promise<void> {
        const plotly = this.#activePlotly
        if (!plotly) {
            return
        }

        const traceCount = this.getTraces().length
        if (traceCount === 0) {
            return
        }

        const indices = Array.from({ length: traceCount }, (_, index) => index)
        await plotly.deleteTraces(this.#container, indices)
    }

    /**
     * Returns the live trace at `index` (from `container.data`), or `undefined`.
     */
    getTrace(index: number): PlotTrace | undefined {
        return this.getTraces()[index]
    }

    /**
     * Returns all live traces currently rendered in the container (or `[]` if uninitialized).
     */
    getTraces(): PlotTrace[] {
        if (!this.#activePlotly) {
            return []
        }

        const graphContainer = this.#container as PlotlyGraphContainer
        return graphContainer.data ?? []
    }

    /**
     * Toggles a single trace's visibility (`true`, `false`, or `'legendonly'`) via `restyle`.
     */
    async setTraceVisibility(
        index: number,
        visible: boolean | 'legendonly'
    ): Promise<void> {
        await this.restyle({ visible }, index)
    }

    /**
     * Updates trace styling/data properties in place via `Plotly.restyle`.
     */
    async restyle(
        update: Record<string, unknown>,
        traceIndices?: number | number[]
    ): Promise<void> {
        const plotly = this.#activePlotly
        if (!plotly) {
            return
        }

        const plotlyUpdate = update as unknown as PlotlyTypes.Data
        if (traceIndices !== undefined) {
            await plotly.restyle(this.#container, plotlyUpdate, traceIndices)
            return
        }

        await plotly.restyle(this.#container, plotlyUpdate)
    }

    /**
     * Streams additional points onto existing traces via `Plotly.extendTraces`.
     */
    async extendTraces(
        update: { x?: PlotDatum[][]; y?: PlotDatum[][] },
        traceIndices: number[],
        maxPoints?: number
    ): Promise<void> {
        const plotly = this.#activePlotly
        if (!plotly) {
            return
        }

        const plotlyUpdate = update as unknown as PlotlyTypes.Data
        if (maxPoints !== undefined) {
            await plotly.extendTraces(
                this.#container,
                plotlyUpdate,
                traceIndices,
                maxPoints
            )
            return
        }

        await plotly.extendTraces(this.#container, plotlyUpdate, traceIndices)
    }

    /**
     * Sets an explicit `[start, end]` range on `axis` via `Plotly.relayout`.
     */
    async setAxisRange(
        axis: PlotAxisName,
        range: [PlotDatum, PlotDatum]
    ): Promise<void> {
        const plotlyAxis = AXIS_MAP[axis]
        await this.relayout({
            [`${plotlyAxis}.range`]: range,
            [`${plotlyAxis}.autorange`]: false,
        })
    }

    /**
     * Reads the resolved `[start, end]` range for `axis` from `_fullLayout`, or `null`.
     */
    getAxisRange(axis: PlotAxisName): [PlotDatum, PlotDatum] | null {
        if (!this.#activePlotly) {
            return null
        }

        const graphContainer = this.#container as PlotlyGraphContainer
        const range = graphContainer._fullLayout?.[AXIS_MAP[axis]]?.range

        if (!range || range.length < 2) {
            return null
        }

        return [range[0], range[1]]
    }

    async #zoomBy(factor: number): Promise<void> {
        if (!this.#activePlotly) {
            return
        }

        const update: Record<string, unknown> = {}

        for (const axis of ['x', 'y'] as const) {
            const currentRange = this.getAxisRange(axis)
            if (!currentRange) {
                continue
            }

            const scaledRange = scaleAxisRange(currentRange, factor)
            if (scaledRange) {
                const plotlyAxis = AXIS_MAP[axis]
                update[`${plotlyAxis}.range`] = scaledRange
                update[`${plotlyAxis}.autorange`] = false
            }
        }

        if (Object.keys(update).length > 0) {
            await this.relayout(update)
        }
    }

    /**
     * Zooms in around the current x/y axis centers by `factor` (default `0.5`).
     */
    async zoomIn(factor = 0.5): Promise<void> {
        await this.#zoomBy(factor)
    }

    /**
     * Zooms out around the current x/y axis centers by `factor` (default `2`).
     */
    async zoomOut(factor = 2): Promise<void> {
        await this.#zoomBy(factor)
    }

    /**
     * Resets x and y axes back to autorange (`xaxis.autorange: true`, `yaxis.autorange: true`).
     */
    async resetView(): Promise<void> {
        if (!this.#activePlotly) {
            return
        }

        await this.relayout({
            'xaxis.autorange': true,
            'yaxis.autorange': true,
        })
        this.#callbacks.onStatus?.(ACTION_ANNOUNCEMENTS['zoom:reset'])
    }

    /**
     * Fits axes to the rendered data (alias for autorange reset).
     */
    async fitToData(): Promise<void> {
        if (!this.#activePlotly) {
            return
        }

        await this.relayout({
            'xaxis.autorange': true,
            'yaxis.autorange': true,
        })
        this.#callbacks.onStatus?.(ACTION_ANNOUNCEMENTS['zoom:auto'])
    }

    /**
     * Applies partial layout updates in place via `Plotly.relayout`.
     */
    async relayout(update: Record<string, unknown>): Promise<void> {
        const plotly = this.#activePlotly
        if (!plotly) {
            return
        }

        await plotly.relayout(this.#container, update as Partial<PlotlyTypes.Layout>)
        if (!this.#isDestroyed) {
            this.#syncParts()
            this.#syncModebarAccessibility()
        }
    }

    /**
     * Forces Plotly to recompute container dimensions via `Plotly.Plots.resize`.
     */
    refresh(): void {
        const plotly = this.#activePlotly
        if (!plotly) {
            return
        }

        const { width, height } = this.#container.getBoundingClientRect()
        if (width > 0 && height > 0) {
            plotly.Plots.resize(this.#container)
        }
    }

    // -------------------------------------------------------------------------
    // Block 4: Export Operations
    // -------------------------------------------------------------------------

    /**
     * Renders the current plot to a data URL string via `Plotly.toImage`.
     */
    async toImage(options?: PlotExportOptions): Promise<string> {
        const plotly = this.#activePlotly
        if (!plotly) {
            return ''
        }

        const exportOptions: PlotlyTypes.ToImgopts = {
            format: options?.format ?? 'png',
            ...(options?.width !== undefined && { width: options.width }),
            ...(options?.height !== undefined && { height: options.height }),
            ...(options?.scale !== undefined && { scale: options.scale }),
        }

        return plotly.toImage(this.#container, exportOptions)
    }

    /**
     * Triggers a browser download of the current plot image via `Plotly.downloadImage`.
     */
    async downloadImage(options?: PlotExportOptions): Promise<void> {
        const plotly = this.#activePlotly
        if (!plotly) {
            return
        }

        const downloadOptions: PlotlyTypes.DownloadImgopts = {
            format: options?.format ?? 'png',
            filename: options?.filename ?? 'terra-plot',
            ...(options?.width !== undefined && { width: options.width }),
            ...(options?.height !== undefined && { height: options.height }),
            ...(options?.scale !== undefined && { scale: options.scale }),
        }

        await plotly.downloadImage(this.#container, downloadOptions)
        if (!this.#isDestroyed) {
            this.#callbacks.onStatus?.('Downloading plot image')
        }
    }

    /**
     * Serializes visible trace x/y series into a CSV string with escaped headers/cells.
     */
    toCsv(): string {
        const visibleTraces = this.getTraces().filter(
            trace => trace.visible !== false && trace.visible !== 'legendonly'
        )

        if (visibleTraces.length === 0) {
            return ''
        }

        const traceLabel = (trace: PlotTrace, index: number) =>
            trace.name?.trim() || `Trace ${index + 1}`

        if (haveSharedX(visibleTraces)) {
            const headers = [
                'x',
                ...visibleTraces.map((trace, index) => traceLabel(trace, index)),
            ]
            const rowCount = Math.max(
                visibleTraces[0].x?.length ?? 0,
                ...visibleTraces.map(trace => trace.y?.length ?? 0)
            )
            const rows: unknown[][] = []

            for (let row = 0; row < rowCount; row += 1) {
                rows.push([
                    visibleTraces[0].x?.[row],
                    ...visibleTraces.map(trace => trace.y?.[row]),
                ])
            }

            return serializeCsv(headers, rows)
        }

        const headers = visibleTraces.flatMap((trace, index) => {
            const label = traceLabel(trace, index)
            return [`${label} (x)`, `${label} (y)`]
        })
        const rowCount = Math.max(
            ...visibleTraces.map(trace =>
                Math.max(trace.x?.length ?? 0, trace.y?.length ?? 0)
            )
        )
        const rows: unknown[][] = []

        for (let row = 0; row < rowCount; row += 1) {
            rows.push(
                visibleTraces.flatMap(trace => [trace.x?.[row], trace.y?.[row]])
            )
        }

        return serializeCsv(headers, rows)
    }

    /**
     * Triggers a browser download of `toCsv()` as a `.csv` file.
     */
    downloadCsv(filename = 'terra-plot.csv'): void {
        const csv = this.toCsv()
        if (!csv) {
            return
        }

        downloadCsvFile(csv, filename)
        this.#callbacks.onStatus?.('Downloading plot CSV')
    }
}
