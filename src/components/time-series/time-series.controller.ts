import type { StatusRenderer } from '@lit/task'
import { initialState, Task } from '@lit/task'
import type { ReactiveControllerHost } from 'lit'
// @ts-expect-error
import type { Data, PlotData } from 'plotly.js-dist-min'
import * as Plotly from 'plotly.js-dist-min'
import type { SubsetJobError, SubsetJobStatus } from '../../apis/harmony.api.js'
import { FINAL_STATUSES, harmonyApi, Status } from '../../apis/harmony.api.js'
import { CollectionController } from '../../controllers/collection.controller.js'
import { HarmonyRequestController } from '../../controllers/harmony-request.controller.js'
import { calculateDataPoints, calculateDateChunks } from '../../lib/dataset.js'
import { HarmonyRequest } from '../../lib/harmony/harmony.request.js'
import { ThumbnailService } from '../../lib/thumbnails/thumbnail.service.js'
import type { QueryClientHost } from '../../mixins/query-client.mixin.js'
import { TimeInterval } from '../../types.js'
import { formatDate, getUTCDate, isDateRangeContained } from '../../utilities/date.js'
import { extractHarmonyError } from '../../utilities/harmony.js'
import type { Variable } from '../browse-variables/browse-variables.types.js'
import { LatLng } from '../map/models/LatLng.js'
import { LatLngBounds } from '../map/models/LatLngBounds.js'
import type TerraTimeSeries from './time-series.component.js'
import {
    type TimeSeriesCsvHeader,
    type TimeSeriesData,
    type TimeSeriesDataRow,
    type TimeSeriesExportSeries,
    type TimeSeriesMetadata,
    TimeSeriesReconciliationStatus,
    type VariableDbEntry,
} from './time-series.types.js'
import TimeSeriesCacheService from './time-series-cache.service.js'
import { mergeTimeSeriesHeaders, parseTimeSeriesCsv } from './time-series-csv.js'

const NUM_DATAPOINTS_TO_WARN_USER = 50000
const HARMONY_LINK_PROXY_URL =
    'https://lpo4uv7f0h.execute-api.us-east-1.amazonaws.com/default/harmony-link-proxy'
const HARMONY_STATUS_WAIT_INTERVAL_MS = 300
const MAX_CONCEPT_ID_WAIT_MS = 10000
const MAX_GAP_FILL_PASSES = 4
// Matches Cloud Giovanni / Harmony GAS timestamps that omit an explicit timezone
// suffix (`YYYY-MM-DD HH:mm`, `YYYY-MM-DDTHH:mm:ss`, `YYYY-MM-DDTHH:mm:ss.nnnnnnnnn`).
// Upstream columns are UTC, whereas `new Date(...)` interprets timezone-less
// date-time strings in the browser's local timezone.
const NAIVE_UTC_TIMESTAMP =
    /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2})(?:\.(\d+))?)?$/

export const plotlyDefaultData: Partial<PlotData> = {
    // holds the default Plotly configuration options.
    // see https://plotly.com/javascript/time-series/
    type: 'scatter',
    mode: 'lines',
}

export class TimeSeriesController {
    #userConfirmedWarning = false
    #cacheService = new TimeSeriesCacheService()
    #thumbnailService = new ThumbnailService()
    #lastHarmonyJobId: string | undefined
    #lastFetchedVariableIds: string | undefined
    #collectionController: CollectionController
    #harmonyRequestController: HarmonyRequestController

    host: ReactiveControllerHost & TerraTimeSeries & QueryClientHost
    emptyPlotData: Partial<Data>[] = [
        {
            ...plotlyDefaultData,
            x: [],
            y: [],
        },
    ]

    task: Task<readonly unknown[], Partial<Data>[]>

    //? we want to KEEP the last fetched data when a user cancels, not revert back to an empty plot
    //? Lit behavior is to set the task.value to undefined when aborted
    lastTaskValue: Partial<Data>[] | undefined

    metadata: TimeSeriesMetadata

    /**
     * Per-variable export payloads retained alongside `lastTaskValue` for CSV/ZIP downloads.
     * Kept separate from `this.metadata` (which only reflects the first series) so
     * multi-variable exports preserve each variable's own header, rows, and provenance.
     */
    lastSeriesResults: TimeSeriesExportSeries[] | undefined

    #emitChunkProgress(currentChunk: number, totalChunks: number) {
        this.host.dispatchEvent(
            new CustomEvent('terra-time-series-chunk-progress-change', {
                detail: {
                    currentChunk,
                    totalChunks,
                },
                bubbles: true,
                composed: true,
            })
        )
    }

    constructor(host: ReactiveControllerHost & TerraTimeSeries & QueryClientHost) {
        this.host = host
        this.#collectionController = new CollectionController(this.host, {
            getCollectionEntryId: () => this.#getCollectionEntryId(),
            getBearerToken: () => this.host.bearerToken,
        })
        this.#harmonyRequestController = new HarmonyRequestController(this.host)

        // When a jobId is provided without the other required params, fetch the job
        // and hydrate the host properties from the original request URL so the main
        // task can run as normal.
        new Task(host, {
            task: async (_args, { signal }) => {
                const { jobId } = this.host

                if (
                    !jobId ||
                    !this.host.bearerToken ||
                    (this.host.startDate && this.host.endDate && this.host.location)
                ) {
                    return
                }

                const jobStatus = await harmonyApi.getJobStatus(jobId, {
                    bearerToken: this.host.bearerToken,
                    signal,
                })

                const parsed = HarmonyRequest.fromUrl(jobStatus.request)
                const {
                    startDate,
                    endDate,
                    location,
                    variables,
                    variableConceptIds,
                } = parsed.options

                if (startDate) this.host.startDate = startDate
                if (endDate) this.host.endDate = endDate

                if (location instanceof LatLng) {
                    this.host.location = `${location.lat},${location.lng}`
                } else if (location instanceof LatLngBounds) {
                    const [w, s, e, n] = [
                        location.getWest(),
                        location.getSouth(),
                        location.getEast(),
                        location.getNorth(),
                    ]
                    this.host.location = `${w},${s},${e},${n}`
                }

                // Set variable entry id so the variable task fires and resolves catalogVariable
                const variableId = variables?.[0] ?? variableConceptIds?.[0]
                if (variableId && !this.host.variableEntryId) {
                    this.host.variableEntryId = variableId
                }

                this.host.requestUpdate()
            },
            args: () => [this.host.jobId, this.host.bearerToken],
        })

        this.task = new Task(host, {
            // passing the signal in so the fetch request will be aborted when the task is aborted
            task: async (_args, { signal }) => {
                if (
                    !this.#getRequestedVariables().length ||
                    !this.host.startDate ||
                    !this.host.endDate ||
                    !this.host.location
                ) {
                    const currentVariableIds = this.#getRequestedVariables()
                        .map(v => v.dataFieldId)
                        .join('|')
                    if (currentVariableIds !== this.#lastFetchedVariableIds) {
                        this.lastTaskValue = undefined
                        this.lastSeriesResults = undefined
                    }
                    return initialState
                }

                const requestedVariables = this.#getRequestedVariables()

                // fetch each requested variable independently and render each as a separate trace
                const seriesResults = await Promise.all(
                    requestedVariables.map(async variable => {
                        const timeSeries = await this.#loadTimeSeries(
                            signal,
                            variable
                        )

                        // Filter out fill values from the data
                        const filteredData = this.#filterFillValues(
                            timeSeries.data,
                            timeSeries.metadata?.undef
                        )

                        return {
                            variable,
                            timeSeries,
                            filteredData,
                        }
                    })
                )

                this.metadata = seriesResults[0]?.timeSeries.metadata
                this.lastSeriesResults = seriesResults.map(
                    ({ variable, timeSeries, filteredData }) => ({
                        variable,
                        timeSeries,
                        data: filteredData,
                        reconciliationStatus:
                            timeSeries.reconciliationStatus ??
                            TimeSeriesReconciliationStatus.SingleRequest,
                    })
                )
                this.#lastFetchedVariableIds = this.#getRequestedVariables()
                    .map(v => v.dataFieldId)
                    .join('|')

                // map each variable result to its own Plotly trace
                this.lastTaskValue = seriesResults.map(
                    ({ variable, filteredData }) => ({
                        ...plotlyDefaultData,
                        name:
                            variable.dataFieldLongName ??
                            variable.dataFieldShortName ??
                            variable.dataFieldId,
                        hovertemplate: variable.dataFieldUnits
                            ? `%{x}<br>%{y} ${variable.dataFieldUnits}<extra>%{fullData.name}</extra>`
                            : '%{x}<br>%{y}<extra>%{fullData.name}</extra>',
                        x: filteredData.map(row => row.timestamp),
                        y: filteredData.map(row => row.value),
                    })
                )

                const firstSeries = seriesResults[0]
                if (!firstSeries) {
                    return this.lastTaskValue ?? this.emptyPlotData
                }

                this.host.emit('terra-time-series-data-change', {
                    detail: {
                        data: firstSeries.timeSeries,
                        variable: firstSeries.variable,
                        series: seriesResults.map(({ variable, timeSeries }) => ({
                            variable,
                            data: timeSeries,
                        })),
                        startDate: formatDate(this.host.startDate),
                        endDate: formatDate(this.host.endDate),
                        location: this.host.location,
                    },
                })

                if (this.#lastHarmonyJobId) {
                    this.#capturePlotThumbnail(this.#lastHarmonyJobId).catch(
                        console.error
                    )
                }

                return this.lastTaskValue
            },
            args: () => [
                this.host.catalogVariable,
                this.host.catalogVariables,
                this.host.startDate,
                this.host.endDate,
                this.host.location,
            ],
        })
    }

    #getRequestedVariables(): Variable[] {
        if (this.host.catalogVariables?.length) {
            return this.host.catalogVariables
        }

        if (this.host.catalogVariable) {
            return [this.host.catalogVariable]
        }

        return []
    }

    async #loadTimeSeries(signal: AbortSignal, catalogVariable: Variable) {
        const hostStartDate = this.host.startDate
        const hostEndDate = this.host.endDate

        if (!hostStartDate || !hostEndDate)
            throw new Error(
                'Start and end date are required to fetch time series data'
            )

        const hasTimeComponent = (dateStr: string) => /T\d{2}:\d{2}/.test(dateStr)
        const startDate = getUTCDate(hostStartDate)
        const endDate = getUTCDate(hostEndDate, !hasTimeComponent(hostEndDate))
        const cacheKey = this.getCacheKeyForVariable(catalogVariable)
        const variableEntryId = catalogVariable.dataFieldId

        // If a job ID is provided, skip cache/chunking and directly wait for that job
        if (this.host.jobId) {
            const jobStatus = await this.#waitForHarmonyJob(this.host.jobId, signal)

            if (jobStatus.status === Status.FAILED) {
                const errorMessage =
                    jobStatus.message ||
                    jobStatus.errors?.[0]?.message ||
                    'The subset job failed'
                const error = new Error(errorMessage)
                this.#handleHarmonyError(error, jobStatus.errors)
                throw error
            }

            if (
                jobStatus.status === Status.COMPLETE_WITH_ERRORS &&
                jobStatus.errors &&
                jobStatus.errors.length > 0
            ) {
                const errorMessage =
                    jobStatus.errors[0].message ||
                    'The subset job completed with errors'
                const error = new Error(errorMessage)
                this.#handleHarmonyError(error, jobStatus.errors)
                throw error
            }

            const dataLink = jobStatus.links.find(link => link.rel === 'data')?.href
            if (!dataLink) {
                const error = new Error('No data link found for Harmony job')
                this.#handleHarmonyError(error, jobStatus.errors)
                throw error
            }

            this.#lastHarmonyJobId = this.host.jobId
            const jobSeries = await this.#fetchHarmonyDataLink(dataLink, signal)
            return {
                ...jobSeries,
                reconciliationStatus: TimeSeriesReconciliationStatus.SingleRequest,
            }
        }

        // check the database for any existing data (only when cache is enabled)
        const existingTerraData = this.host.cache
            ? await this.#cacheService.getValidCacheEntry(cacheKey)
            : undefined
        const existingStartDate = existingTerraData?.startDate
            ? getUTCDate(existingTerraData.startDate)
            : undefined
        const existingEndDate = existingTerraData?.endDate
            ? getUTCDate(existingTerraData.endDate, true)
            : undefined

        if (
            existingTerraData &&
            existingStartDate &&
            existingEndDate &&
            isDateRangeContained(
                startDate,
                endDate,
                existingStartDate,
                existingEndDate
            ) &&
            this.#cacheService.isCacheValid(existingTerraData)
        ) {
            console.debug(
                'Returning existing time series data from cache ',
                this.getCacheKey()
            )

            return this.#sliceCachedTimeSeries(existingTerraData, startDate, endDate)
        }

        // Calculate what data we need to fetch (accounting for data we already have)
        const dataGaps = this.#cacheService.calculateDataGaps(
            startDate,
            endDate,
            existingTerraData
        )

        if (dataGaps.length === 0 && existingTerraData) {
            return this.#sliceCachedTimeSeries(existingTerraData, startDate, endDate)
        }

        // We have gaps, so we'll need to request new data.
        // Use iterative gap-fill passes so if an initial large request returns a
        // truncated window, we continue fetching missing leading/trailing ranges.
        let allData: TimeSeriesDataRow[] = existingTerraData?.data || []
        let metadata: TimeSeriesMetadata = (existingTerraData?.metadata ||
            {}) as TimeSeriesMetadata
        let header: TimeSeriesCsvHeader | undefined = existingTerraData?.header
        let fetchedChunkCount = 0
        let pendingGaps = dataGaps

        for (
            let pass = 0;
            pass < MAX_GAP_FILL_PASSES && pendingGaps.length > 0;
            pass++
        ) {
            const detectedInterval = allData.length
                ? this.#detectTimeInterval(allData)
                : existingTerraData?.data
                  ? this.#detectTimeInterval(existingTerraData.data)
                  : null
            const timeInterval =
                detectedInterval ||
                (catalogVariable.dataProductTimeInterval as TimeInterval) ||
                TimeInterval.Daily

            const allChunks: Array<{ start: Date; end: Date }> = []
            for (const gap of pendingGaps) {
                const chunks = calculateDateChunks(timeInterval, gap.start, gap.end)
                allChunks.push(...chunks)
            }

            const shouldReportChunkProgress = allChunks.length > 1
            const previousDataLength = allData.length

            try {
                for (const [index, chunk] of allChunks.entries()) {
                    if (shouldReportChunkProgress) {
                        this.#emitChunkProgress(index + 1, allChunks.length)
                    }

                    const result = await this.#fetchTimeSeriesChunk(
                        variableEntryId,
                        chunk.start,
                        chunk.end,
                        signal,
                        catalogVariable
                    )

                    fetchedChunkCount += 1
                    allData = [...allData, ...result.data]
                    const mergedHeader = mergeTimeSeriesHeaders(
                        { header, metadata },
                        { header: result.header, metadata: result.metadata }
                    )
                    header = mergedHeader.header
                    metadata = mergedHeader.metadata

                    allData = this.#cacheService.deduplicateByTimestamp(allData)

                    // Persist progressive chunk results so successful chunks are
                    // retained even if a later chunk is cancelled or fails.
                    if (this.host.cache) {
                        const progressiveStatus =
                            existingTerraData || fetchedChunkCount > 1
                                ? TimeSeriesReconciliationStatus.StitchedChunks
                                : TimeSeriesReconciliationStatus.SingleRequest
                        await this.#cacheService.storeConsolidatedData({
                            cacheKey,
                            variableEntryId,
                            environment: this.host.environment,
                            metadata,
                            header,
                            reconciliationStatus: progressiveStatus,
                            data: allData,
                        })
                    }
                }
            } finally {
                if (shouldReportChunkProgress) {
                    this.#emitChunkProgress(0, 0)
                }
            }

            // No progress means we've reached the available data limits.
            if (allData.length === previousDataLength) {
                break
            }

            const sortedData = [...allData].sort(
                (a, b) =>
                    new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
            )

            const synthesizedCoverage: VariableDbEntry | undefined =
                sortedData.length > 0
                    ? ({
                          variableEntryId,
                          key: cacheKey,
                          startDate: sortedData[0].timestamp,
                          endDate: sortedData[sortedData.length - 1].timestamp,
                          cachedAt: Date.now(),
                          metadata: metadata as TimeSeriesMetadata,
                          data: sortedData,
                          environment: this.host.environment,
                      } as VariableDbEntry)
                    : undefined

            pendingGaps = this.#cacheService.calculateDataGaps(
                startDate,
                endDate,
                synthesizedCoverage
            )
        }

        const wasStitched = Boolean(existingTerraData) || fetchedChunkCount > 1
        const storedReconciliationStatus = wasStitched
            ? TimeSeriesReconciliationStatus.StitchedChunks
            : TimeSeriesReconciliationStatus.SingleRequest

        const consolidatedResult: TimeSeriesData = {
            metadata,
            header,
            reconciliationStatus: storedReconciliationStatus,
            data: allData,
        }

        // Save the consolidated data to IndexedDB (including fill values to avoid unnecessary API requests).
        // Pass the requested start/end so that the stored range covers the full requested window even
        // if Harmony returned data starting after the requested start (e.g. no data before Jan 15).
        // Without this, every future request for the same range would detect a gap and fire a new job.
        // Only when cache mode is enabled
        if (this.host.cache) {
            await this.#cacheService.storeConsolidatedData({
                cacheKey,
                variableEntryId,
                environment: this.host.environment,
                metadata: consolidatedResult.metadata,
                header: consolidatedResult.header,
                reconciliationStatus: storedReconciliationStatus,
                data: allData,
                requestedStartDate: startDate,
                requestedEndDate: endDate,
            })
        }

        // Filter fill values before returning (but keep them in cache)
        const filteredData = this.#filterFillValues(allData, metadata?.undef)
        const inRange = this.#cacheService.getDataInRange(
            {
                metadata: consolidatedResult.metadata,
                header: consolidatedResult.header,
                data: filteredData,
            },
            startDate,
            endDate
        )

        // Even a single server response can require reconciliation if `getDataInRange`
        // trimmed rows outside the requested window.
        const finalReconciliationStatus = wasStitched
            ? TimeSeriesReconciliationStatus.StitchedChunks
            : inRange.data.length < filteredData.length
              ? TimeSeriesReconciliationStatus.CachedSlice
              : TimeSeriesReconciliationStatus.SingleRequest

        return {
            ...inRange,
            reconciliationStatus: finalReconciliationStatus,
        }
    }

    /**
     * Filters fill values, slices a cached entry to `[startDate, endDate]`, and
     * computes the resulting provenance (`CachedSlice` if rows were trimmed,
     * `StitchedChunks` if the cached entry was originally stitched, otherwise `CachedExact`).
     */
    #sliceCachedTimeSeries(
        existingTerraData: VariableDbEntry,
        startDate: Date,
        endDate: Date
    ): TimeSeriesData {
        const filteredData = this.#filterFillValues(
            existingTerraData.data,
            existingTerraData.metadata?.undef
        )
        const sliced = this.#cacheService.getDataInRange(
            {
                ...existingTerraData,
                data: filteredData,
            },
            startDate,
            endDate
        )

        const reconciliationStatus =
            sliced.data.length < filteredData.length
                ? TimeSeriesReconciliationStatus.CachedSlice
                : existingTerraData.reconciliationStatus ===
                    TimeSeriesReconciliationStatus.StitchedChunks
                  ? TimeSeriesReconciliationStatus.StitchedChunks
                  : TimeSeriesReconciliationStatus.CachedExact

        return {
            ...sliced,
            reconciliationStatus,
        }
    }

    /**
     * Fetches a single chunk of time series data
     */
    async #fetchTimeSeriesChunk(
        variableEntryId: string,
        startDate: Date,
        endDate: Date,
        signal: AbortSignal,
        catalogVariable: Variable
    ): Promise<TimeSeriesData> {
        // Check if we need to warn the user about data point limits
        if (
            !this.#userConfirmedWarning &&
            !this.#checkDataPointLimits(catalogVariable, startDate, endDate)
        ) {
            // User needs to confirm before proceeding
            throw new Error('User cancelled data point warning')
        }

        // Reset the confirmation flag after using it
        this.#userConfirmedWarning = false

        const location = this.#parseLocationInput()
        const isBoundingBoxLocation = location instanceof LatLngBounds
        const collectionConceptId = await this.#waitForCollectionConceptId(signal)

        const harmonyRequest = new HarmonyRequest({
            collectionConceptId,
            location,
        })
            .variable(variableEntryId)
            .dateRange(startDate.toISOString(), endDate.toISOString())
            .format('text/csv')
            .label('terra-time-series')
            // time series always needs the final data, so never let Harmony pause the job in a PREVIEWING state
            .skipPreview(true)

        if (this.host.applicationId) {
            harmonyRequest.label(this.host.applicationId)
        }

        // add some helpful labels to the request for user experience so users don't just see concept ids
        harmonyRequest.addLabelsFromVariable(catalogVariable)

        if (isBoundingBoxLocation) {
            harmonyRequest.average('area')
        }

        let jobId: string
        try {
            const job = await this.#harmonyRequestController.startJob({
                harmonyRequest,
                options: {
                    signal,
                    bearerToken: this.host.bearerToken,
                    environment: this.host.environment,
                },
            })
            jobId = job.jobID
            this.#lastHarmonyJobId = jobId

            this.host.emit('terra-harmony-job-status-update', {
                detail: job,
            })
        } catch (error) {
            this.#handleHarmonyError(error)
            throw error
        }

        const jobStatus = await this.#waitForHarmonyJob(jobId, signal)

        if (jobStatus.status === Status.FAILED) {
            const errorMessage =
                jobStatus.message ||
                jobStatus.errors?.[0]?.message ||
                'The subset job failed'
            const error = new Error(errorMessage)
            this.#handleHarmonyError(error, jobStatus.errors)
            throw error
        }

        if (
            jobStatus.status === Status.COMPLETE_WITH_ERRORS &&
            jobStatus.errors &&
            jobStatus.errors.length > 0
        ) {
            const errorMessage =
                jobStatus.errors[0].message || 'The subset job completed with errors'
            const error = new Error(errorMessage)
            this.#handleHarmonyError(error, jobStatus.errors)
            throw error
        }

        const dataLink = jobStatus.links.find(link => link.rel === 'data')?.href

        if (!dataLink) {
            const error = new Error('No data link found for Harmony job')
            this.#handleHarmonyError(error, jobStatus.errors)
            throw error
        }

        return this.#fetchHarmonyDataLink(dataLink, signal)
    }

    async #fetchHarmonyDataLink(
        dataLink: string,
        signal: AbortSignal
    ): Promise<TimeSeriesData> {
        const normalizedLink = dataLink.replace('proxy-timeseries', 'timeseries')
        const proxyUrl = `${HARMONY_LINK_PROXY_URL}?url=${encodeURIComponent(normalizedLink)}`

        const response = await fetch(proxyUrl, {
            signal,
            headers: {
                ...(this.host.bearerToken
                    ? { Authorization: `Bearer ${this.host.bearerToken}` }
                    : {}),
            },
        })

        if (!response.ok) {
            const error = new Error(
                `Failed to fetch subset job link contents: ${response.statusText}`
            )
            this.#handleHarmonyError(error)
            throw error
        }

        return this.#parseTimeSeriesCsv(await response.text())
    }

    async #waitForHarmonyJob(
        jobId: string,
        signal: AbortSignal
    ): Promise<SubsetJobStatus> {
        this.#harmonyRequestController.startPollForJobStatus(jobId, {
            bearerToken: this.host.bearerToken,
        })

        while (true) {
            if (signal.aborted) {
                throw new Error('Job polling was aborted')
            }

            const jobStatus = this.#harmonyRequestController.data

            if (jobStatus) {
                this.host.emit('terra-harmony-job-status-update', {
                    detail: jobStatus,
                })
            }

            if (jobStatus?.jobID === jobId && FINAL_STATUSES.has(jobStatus.status)) {
                return jobStatus
            }

            await this.#sleep(HARMONY_STATUS_WAIT_INTERVAL_MS, signal)
        }
    }

    /**
     * the data we receive for the time series is in CSV format, but with metadata at the top
     * this function parses the CSV data and returns an object of the metadata and the data
     */
    #parseTimeSeriesCsv(text: string) {
        return parseTimeSeriesCsv(text, this.#normalizeTimestamp)
    }

    /**
     * Normalizes timestamp format to UTC ISO-8601 across point-based and area-averaged data.
     * Point-based format: `"2019-01-01 06:00"` (UTC, no suffix)
     * Area-averaged format: `"2009-01-01T00:30:00"` or `"2009-01-01T00:30:00.000000000"` (UTC, no suffix)
     * Timezone-less strings are parsed explicitly as UTC rather than letting `new Date()`
     * shift them by the browser's local UTC offset.
     */
    #normalizeTimestamp(timestamp: string): string {
        try {
            const trimmed = timestamp.trim()
            const naiveMatch = NAIVE_UTC_TIMESTAMP.exec(trimmed)
            const parseInput = naiveMatch
                ? `${naiveMatch[1]}T${naiveMatch[2]}:${naiveMatch[3] ?? '00'}${
                      naiveMatch[4]
                          ? `.${naiveMatch[4].slice(0, 3).padEnd(3, '0')}`
                          : ''
                  }Z`
                : trimmed

            const date = new Date(parseInput)

            // Check if the date is valid
            if (Number.isNaN(date.getTime())) {
                console.warn('Invalid timestamp:', timestamp)
                return timestamp
            }

            // Format as ISO 8601 to preserve full time resolution
            // This ensures sub-hourly, hourly, and daily data all maintain their precision
            return date.toISOString()
        } catch (error) {
            // If parsing fails, return the original timestamp
            console.warn('Failed to normalize timestamp:', timestamp, error)
            return timestamp
        }
    }

    /**
     * Filters out fill values from time series data
     */
    #filterFillValues(
        data: TimeSeriesDataRow[],
        fillValue: string | number | undefined
    ): TimeSeriesDataRow[] {
        if (!fillValue) {
            return data
        }

        return data.filter(row => {
            const rowValue = row.value.trim()
            const fillValueStr = String(fillValue).trim()
            // Compare as strings first (most common case)
            if (rowValue === fillValueStr) {
                return false
            }
            // Also compare as numbers to handle formatting differences
            const rowNum = parseFloat(rowValue)
            const fillNum = parseFloat(fillValueStr)
            if (
                !Number.isNaN(rowNum) &&
                !Number.isNaN(fillNum) &&
                rowNum === fillNum
            ) {
                return false
            }
            return true
        })
    }

    render(renderFunctions: StatusRenderer<Partial<Data>[]>) {
        return this.task.render(renderFunctions)
    }

    /**
     * Cancels the in-flight Harmony job server-side (best-effort) and aborts
     * the local data-loading task.
     */
    async cancelJob(): Promise<void> {
        const jobId = this.#harmonyRequestController.jobId

        if (jobId && jobId !== 'new') {
            try {
                await this.#harmonyRequestController.cancelJob({
                    jobId,
                    options: { bearerToken: this.host.bearerToken },
                })
            } catch (error) {
                console.warn('Failed to cancel Harmony job', error)
            }
        }

        this.task.abort('Cancelled time series request')
    }

    /**
     * Gets the cache key for the current time series data
     */
    getCacheKey(): string {
        if (!this.host.location || !this.host.catalogVariable) {
            return ''
        }

        return this.getCacheKeyForVariable(this.host.catalogVariable)
    }

    getCacheKeyForVariable(catalogVariable: Variable): string {
        return this.#cacheService.getCacheKeyForVariable(
            catalogVariable.dataFieldId,
            this.host.location,
            this.host.environment
        )
    }

    /**
     * Checks if the current date range will exceed data point limits
     * Returns true if it's safe to proceed, false if confirmation is needed
     */
    #checkDataPointLimits(catalogVariable: Variable, startDate: Date, endDate: Date) {
        this.host.estimatedDataPoints = calculateDataPoints(
            catalogVariable.dataProductTimeInterval as TimeInterval,
            startDate,
            endDate
        )

        if (this.host.estimatedDataPoints < NUM_DATAPOINTS_TO_WARN_USER) {
            // under the warning limit, user is good to go
            return true
        }

        // show warning and require confirmation from the user
        // TODO: temporarily turning this off
        // this.host.showDataPointWarning = true
        // return false
        return true
    }

    /**
     * Called when the user confirms the data point warning
     */
    confirmDataPointWarning() {
        this.#userConfirmedWarning = true
        this.host.showDataPointWarning = false
    }

    /**
     * Detects the actual time interval from the data by analyzing timestamp differences
     * Returns the detected TimeInterval or null if unable to determine
     */
    #detectTimeInterval(data: TimeSeriesDataRow[]): TimeInterval | null {
        if (data.length < 2) {
            return null
        }

        // Sort data by timestamp to ensure we're analyzing in order
        const sortedData = [...data].sort(
            (a, b) =>
                new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
        )

        // Calculate time differences between consecutive points
        const intervals: number[] = []
        for (let i = 1; i < Math.min(sortedData.length, 100); i++) {
            const prevTime = new Date(sortedData[i - 1].timestamp).getTime()
            const currTime = new Date(sortedData[i].timestamp).getTime()
            const diffMs = currTime - prevTime
            if (diffMs > 0) {
                intervals.push(diffMs)
            }
        }

        if (intervals.length === 0) {
            return null
        }

        // Find the most common interval (mode)
        const intervalCounts = new Map<number, number>()
        intervals.forEach(interval => {
            // Round to nearest minute to handle small variations
            const rounded = Math.round(interval / (1000 * 60)) * (1000 * 60)
            intervalCounts.set(rounded, (intervalCounts.get(rounded) || 0) + 1)
        })

        let mostCommonInterval = 0
        let maxCount = 0
        intervalCounts.forEach((count, interval) => {
            if (count > maxCount) {
                maxCount = count
                mostCommonInterval = interval
            }
        })

        // Convert milliseconds to TimeInterval
        const MILLIS_IN_HOUR = 1000 * 60 * 60
        const MILLIS_IN_DAY = MILLIS_IN_HOUR * 24

        if (mostCommonInterval <= MILLIS_IN_HOUR / 2 + 60000) {
            // 30 minutes or less (with 1 minute tolerance)
            return TimeInterval.HalfHourly
        } else if (mostCommonInterval <= MILLIS_IN_HOUR + 60000) {
            // ~1 hour
            return TimeInterval.Hourly
        } else if (mostCommonInterval <= MILLIS_IN_HOUR * 3 + 60000) {
            // ~3 hours
            return TimeInterval.ThreeHourly
        } else if (mostCommonInterval <= MILLIS_IN_DAY + 60000) {
            // ~1 day
            return TimeInterval.Daily
        } else if (mostCommonInterval <= MILLIS_IN_DAY * 7 + 60000) {
            // ~1 week
            return TimeInterval.Weekly
        }

        // Default to daily if we can't determine
        return TimeInterval.Daily
    }

    #getCollectionEntryId(): string | undefined {
        if (this.host.collection) {
            return this.host.collection
        }

        const variable = this.host.catalogVariable

        if (!variable) {
            return undefined
        }

        return `${variable.dataProductShortName}_${variable.dataProductVersion}`
    }

    async #waitForCollectionConceptId(signal: AbortSignal): Promise<string> {
        const startedAt = Date.now()

        while (Date.now() - startedAt < MAX_CONCEPT_ID_WAIT_MS) {
            if (signal.aborted) {
                throw new Error(
                    'Request aborted while waiting for collection metadata'
                )
            }

            const conceptId = this.#collectionController.conceptId
            if (conceptId) {
                return conceptId
            }

            if (this.#collectionController.collection?.isError) {
                const error = new Error(
                    'Unable to load collection metadata needed for Harmony requests'
                )
                this.#handleHarmonyError(error)
                throw error
            }

            await this.#sleep(HARMONY_STATUS_WAIT_INTERVAL_MS, signal)
        }

        const error = new Error(
            'Timed out waiting for collection metadata needed for Harmony requests'
        )
        this.#handleHarmonyError(error)
        throw error
    }

    #parseLocationInput(): LatLng | LatLngBounds {
        const rawLocation = decodeURIComponent(this.host.location ?? '')
        const rawCoordinates = rawLocation.split(',').map(coord => coord.trim())
        const coordinates = rawCoordinates.map(coord => Number(coord))
        const hasInvalidCoordinates =
            rawCoordinates.some(coord => coord.length === 0) ||
            coordinates.some(value => Number.isNaN(value))

        if (hasInvalidCoordinates) {
            const error = new Error(
                'Invalid location format. Expected "lat,lon" or "west,south,east,north".'
            )

            this.host.dispatchEvent(
                new CustomEvent('terra-time-series-error', {
                    detail: {
                        status: 400,
                        code: 'INVALID_LOCATION',
                        message: error.message,
                        context: rawLocation,
                    },
                    bubbles: true,
                    composed: true,
                })
            )

            throw error
        }

        if (coordinates.length === 2) {
            return new LatLng(coordinates[0], coordinates[1])
        }

        if (coordinates.length === 4) {
            return new LatLngBounds(coordinates)
        }

        const error = new Error(
            'Invalid location format. Expected "lat,lon" or "west,south,east,north".'
        )

        this.host.dispatchEvent(
            new CustomEvent('terra-time-series-error', {
                detail: {
                    status: 400,
                    code: 'INVALID_LOCATION',
                    message: error.message,
                    context: rawLocation,
                },
                bubbles: true,
                composed: true,
            })
        )

        throw error
    }

    async #capturePlotThumbnail(
        harmonyJobId: string,
        delayMs = 1000,
        thumbWidth = 200,
        thumbHeight = 200
    ): Promise<void> {
        // Give Plotly time to finish rendering
        await this.#sleep(delayMs)

        const plotEl = this.host.plot?.base
        if (!plotEl) {
            return
        }

        try {
            const dataUrl = await Plotly.toImage(plotEl as Plotly.PlotlyHTMLElement, {
                format: 'jpeg',
                width: 500,
                height: 500,
            })

            const img = new Image()
            img.src = dataUrl
            await img.decode()

            const canvas = document.createElement('canvas')
            canvas.width = thumbWidth
            canvas.height = thumbHeight
            const ctx = canvas.getContext('2d')
            if (!ctx) return undefined
            ctx.drawImage(img, 0, 0, thumbWidth, thumbHeight)

            const blob = await new Promise<Blob>((resolve, reject) =>
                canvas.toBlob(
                    b => (b ? resolve(b) : reject(new Error('toBlob failed'))),
                    'image/jpeg',
                    0.8
                )
            )

            await this.#thumbnailService.store(harmonyJobId, blob)
        } catch (error) {
            console.error('Failed to capture time series thumbnail', error)
        }
    }

    #sleep(ms: number, signal?: AbortSignal): Promise<void> {
        return new Promise((resolve, reject) => {
            const timeoutId = setTimeout(() => {
                if (signal) {
                    signal.removeEventListener('abort', handleAbort)
                }
                resolve()
            }, ms)

            const handleAbort = () => {
                clearTimeout(timeoutId)
                reject(new Error('Operation aborted'))
            }

            if (signal) {
                signal.addEventListener('abort', handleAbort, { once: true })
            }
        })
    }

    /**
     * Handles errors from Harmony GraphQL operations and dispatches them as events
     */
    #handleHarmonyError(error: unknown, jobErrors?: Array<SubsetJobError>): void {
        const errorDetails = extractHarmonyError(error, jobErrors)

        // Dispatch the error event
        this.host.dispatchEvent(
            new CustomEvent('terra-time-series-error', {
                detail: errorDetails,
                bubbles: true,
                composed: true,
            })
        )
    }
}
