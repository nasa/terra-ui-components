import { escapeCsvCell, serializeCsv } from '../../utilities/csv.js'
import { getUTCDate } from '../../utilities/date.js'
import type { ZipEntry } from '../../utilities/zip.js'
import type {
    TimeSeriesCsvHeader,
    TimeSeriesCsvHeaderEntry,
    TimeSeriesData,
    TimeSeriesDataRow,
    TimeSeriesExportSeries,
    TimeSeriesHeaderConflict,
    TimeSeriesMetadata,
} from './time-series.types.js'
import { TimeSeriesReconciliationStatus } from './time-series.types.js'

export type TimeSeriesHeaderSource = {
    header?: TimeSeriesCsvHeader
    metadata?: Partial<TimeSeriesMetadata>
}

export type ReconcileTimeSeriesHeaderOptions = {
    header?: TimeSeriesCsvHeader
    metadata?: Partial<TimeSeriesMetadata>
    data: TimeSeriesDataRow[]
    variableName?: string
    requestedStartDate?: string
    requestedEndDate?: string
    reconciliationStatus: TimeSeriesReconciliationStatus
    exportedAt?: Date
}

export type TimeSeriesFilenameOptions = {
    variableId?: string
    location?: string
    startDate?: string
    endDate?: string
}

export type BuildTimeSeriesExportFilesOptions = {
    series: TimeSeriesExportSeries[]
    location?: string
    startDate?: string
    endDate?: string
    exportedAt?: Date
}

/**
 * Normalized (lowercase) header keys derived from the requested date window or
 * aggregate statistics. Centralizing them here guarantees `mergeTimeSeriesHeaders`
 * and `reconcileTimeSeriesHeader` always agree on which keys are reconciled.
 */
const RECONCILED_HEADER_KEY = {
    BeginTime: 'begin_time',
    EndTime: 'end_time',
    RequestTime: 'request_time',
    Mean: 'mean',
    UserStartDate: 'user start date:',
    UserEndDate: 'user end date:',
    UrlToReproduceResults: 'url to reproduce results:',
} as const

const RECONCILED_HEADER_KEYS = new Set<string>(Object.values(RECONCILED_HEADER_KEY))

const DEFAULT_CSV_FILENAME_PREFIX = 'time-series-data'
const DEFAULT_ZIP_FILENAME_PREFIX = 'time-series'
const CSV_EXTENSION = '.csv'
const ZIP_EXTENSION = '.zip'
const EXPORT_NOTES_FILENAME = 'CSV_Notes.txt'

// ============================================================================
// Public API (ordered top-down along the parse -> merge -> reconcile -> export flow)
// ============================================================================

/**
 * Parses a Cloud Giovanni time-series CSV (Point `/timeseries`, Harmony GAS,
 * or Classic Giovanni 4) into structured header metadata and normalized data rows.
 *
 * Splits header lines on the first comma only so unquoted multi-comma bounding
 * boxes (Harmony GAS) and quoted titles/URLs (Classic G4) are never truncated.
 */
export function parseTimeSeriesCsv(
    text: string,
    normalizeTimestamp: (time: string) => string
): TimeSeriesData {
    const rawLines = text.split(/\r?\n/)
    const entries: TimeSeriesCsvHeaderEntry[] = []
    const metadata: Partial<TimeSeriesMetadata> = {}
    const data: TimeSeriesDataRow[] = []
    let dataHeaders: string[] = []
    let inDataSection = false // Flips to true once we pass the column header row
    let hasBlankLineBeforeData = false
    let separatorLine: string | undefined
    let sawBlankLineAfterHeader = false
    let pendingSeparatorLine: string | undefined

    for (const rawLine of rawLines) {
        const trimmed = rawLine.trim()

        // Phase 1: Metadata header lines at the top of the CSV
        if (!inDataSection) {
            // Harmony GAS emits a bare `,` (empty 2-column CSV row) where `/timeseries`
            // and Classic G4 emit an empty line; treat both as header-to-data separators
            // and keep non-empty separators verbatim for downstream pandas/csv.reader parity.
            if (trimmed === '' || /^,+$/.test(trimmed)) {
                if (entries.length > 0) {
                    sawBlankLineAfterHeader = true
                    pendingSeparatorLine = trimmed || undefined
                }

                continue
            }

            // Lowercase check provides resilience against server casing changes while
            // preserving the original casing in `dataHeaders`.
            const lower = trimmed.toLowerCase()
            // Keep the trailing comma on 'time,' so keys like 'time_resolution' don't match.
            if (lower.startsWith('timestamp (utc)') || lower.startsWith('time,')) {
                hasBlankLineBeforeData = sawBlankLineAfterHeader
                separatorLine = pendingSeparatorLine
                dataHeaders = trimmed.split(',').map(header => header.trim())
                inDataSection = true

                continue
            }

            const commaIndex = rawLine.indexOf(',')
            if (commaIndex === -1) {
                continue
            }

            const key = rawLine.slice(0, commaIndex).trim()
            if (!key) {
                continue
            }

            // Do not trim `rawValue`: preserves Classic Giovanni 4's intentional
            // leading whitespace and RFC 4180 quoting verbatim for export.
            const rawValue = rawLine.slice(commaIndex + 1)
            entries.push({ key, rawValue })
            metadata[key] = unquoteCsvHeaderValue(rawValue)

            continue
        }

        // Phase 2: Data rows below the column header (`inDataSection === true`)
        if (trimmed === '') {
            continue
        }

        const parts = trimmed.split(',')
        if (parts.length === dataHeaders.length) {
            data.push({
                timestamp: normalizeTimestamp(parts[0].trim()),
                value: parts[1].trim(),
            })
        }
    }

    return {
        metadata: metadata as TimeSeriesMetadata,
        data,
        header: {
            entries,
            hasBlankLineBeforeData,
            ...(separatorLine !== undefined ? { separatorLine } : {}),
            dataHeaders,
        },
    }
}

/**
 * Merges Cloud Giovanni CSV headers and metadata across stitched chunks or
 * cache extensions without blindly overwriting invariant fields.
 *
 * Window-derived and aggregate fields (`begin_time`, `end_time`, `mean`, etc.)
 * are expected to differ and are reconciled later during export. If an invariant
 * field (`unit`, `undef`, `doi`, snapped `lat`/`lon`, etc.) disagrees between
 * chunks, logs a `console.warn`, omits the conflicting field, and records it in
 * `omittedKeys`/`omittedConflicts` so subsequent chunks never re-introduce it
 * and `CSV_Notes.txt` can explain the omission to the user.
 */
export function mergeTimeSeriesHeaders(
    existing: TimeSeriesHeaderSource | undefined,
    incoming: TimeSeriesHeaderSource
): { header?: TimeSeriesCsvHeader; metadata: TimeSeriesMetadata } {
    if (!hasUsableHeaderSource(existing)) {
        return {
            header: cloneHeader(incoming.header),
            metadata: { ...(incoming.metadata ?? {}) } as TimeSeriesMetadata,
        }
    }

    const baseExisting = existing as TimeSeriesHeaderSource
    const baseHeader = cloneHeader(baseExisting.header ?? incoming.header)
    const mergedMetadata: Partial<TimeSeriesMetadata> = {
        ...(baseExisting.metadata ?? {}),
    }

    // Reconciled keys (dates, mean, Request_time) may safely update in metadata;
    // export reconciliation will recompute authoritative values from the final rows.
    if (incoming.metadata) {
        for (const [key, value] of Object.entries(incoming.metadata)) {
            if (value !== undefined && isReconciledHeaderKey(key)) {
                mergedMetadata[key] = value
            }
        }
    }

    const omittedKeyMap = new Map<string, string>()
    const conflicts = new Map<string, TimeSeriesHeaderConflict>()

    for (const sourceHeader of [baseExisting.header, incoming.header]) {
        for (const omittedKey of sourceHeader?.omittedKeys ?? []) {
            omittedKeyMap.set(normalizeHeaderKey(omittedKey), omittedKey)
        }
        for (const conflict of sourceHeader?.omittedConflicts ?? []) {
            const lowerKey = normalizeHeaderKey(conflict.key)
            omittedKeyMap.set(lowerKey, conflict.key)
            for (const value of conflict.values) {
                recordConflictValue(conflicts, lowerKey, conflict.key, value)
            }
        }
    }

    const existingInvariants = extractInvariantFields(baseExisting)
    const incomingInvariants = extractInvariantFields(incoming)

    for (const [lowerKey, inc] of incomingInvariants) {
        if (omittedKeyMap.has(lowerKey)) {
            const displayKey = omittedKeyMap.get(lowerKey) ?? inc.key
            recordConflictValue(conflicts, lowerKey, displayKey, inc.normalized)
            deleteMetadataKeyCaseInsensitive(mergedMetadata, lowerKey)
            continue
        }

        const prev = existingInvariants.get(lowerKey)
        if (prev) {
            if (prev.normalized !== inc.normalized) {
                console.warn(
                    `[terra-time-series] Omitting conflicting CSV header field "${prev.key}" across chunks ("${prev.normalized}" vs "${inc.normalized}").`
                )
                omittedKeyMap.set(lowerKey, prev.key)
                recordConflictValue(conflicts, lowerKey, prev.key, prev.normalized)
                recordConflictValue(conflicts, lowerKey, prev.key, inc.normalized)
                deleteMetadataKeyCaseInsensitive(mergedMetadata, lowerKey)
            }
            continue
        }

        // New invariant field present only in `incoming`: keep it in merged output.
        mergedMetadata[inc.key] = inc.normalized
        if (
            baseHeader &&
            !baseHeader.entries.some(
                entry => normalizeHeaderKey(entry.key) === lowerKey
            )
        ) {
            baseHeader.entries.push({
                key: inc.key,
                rawValue: inc.rawValue ?? inc.normalized,
            })
        }
    }

    if (
        baseExisting.header?.dataHeaders.length &&
        incoming.header?.dataHeaders.length &&
        baseExisting.header.dataHeaders.join(',') !==
            incoming.header.dataHeaders.join(',')
    ) {
        console.warn(
            `[terra-time-series] Conflicting CSV column headers across chunks ("${baseExisting.header.dataHeaders.join(', ')}" vs "${incoming.header.dataHeaders.join(', ')}").`
        )
    }

    if (!baseHeader) {
        return { metadata: mergedMetadata as TimeSeriesMetadata }
    }

    // Filter out any entries whose invariant key is marked omitted.
    baseHeader.entries = baseHeader.entries.filter(
        entry => !omittedKeyMap.has(normalizeHeaderKey(entry.key))
    )

    if (omittedKeyMap.size > 0) {
        baseHeader.omittedKeys = [...omittedKeyMap.values()]
        baseHeader.omittedConflicts = [...conflicts.values()]
    } else {
        delete baseHeader.omittedKeys
        delete baseHeader.omittedConflicts
    }

    return {
        header: baseHeader,
        metadata: mergedMetadata as TimeSeriesMetadata,
    }
}

/**
 * Reconciles window-derived and aggregate header fields against the exported
 * data rows and reconciliation status, returning any user-facing caveats for
 * `CSV_Notes.txt` (omitted conflicts, omitted `mean`, or legacy reconstruction).
 */
export function reconcileTimeSeriesHeader(
    options: ReconcileTimeSeriesHeaderOptions
): { header: TimeSeriesCsvHeader; notes: string[] } {
    const notes: string[] = []
    let header = cloneHeader(options.header)

    if (!header) {
        const legacyEntries: TimeSeriesCsvHeaderEntry[] = []

        for (const [key, value] of Object.entries(options.metadata ?? {})) {
            if (value === undefined) {
                continue
            }

            legacyEntries.push({ key, rawValue: escapeCsvCell(value) })
        }

        if (legacyEntries.length > 0) {
            notes.push(
                'Reconstructed CSV header from legacy cached metadata; raw server header formatting was not stored when this entry was first cached.'
            )
        }

        header = {
            entries: legacyEntries,
            hasBlankLineBeforeData: true,
            dataHeaders: ['Timestamp (UTC)', options.variableName || 'Data'],
        }
    }

    for (const omittedConflict of header.omittedConflicts ?? []) {
        notes.push(
            `Omitted conflicting header field "${omittedConflict.key}" (values observed: ${omittedConflict.values.join(', ')}).`
        )
    }

    const firstRowTime = formatRowTimestamp(options.data[0]?.timestamp)
    const lastRowTime = formatRowTimestamp(
        options.data[options.data.length - 1]?.timestamp
    )
    const requestedStartIso = formatIsoUtcSeconds(options.requestedStartDate, false)
    const requestedEndIso = formatIsoUtcSeconds(options.requestedEndDate, true)
    const formattedMean = computeFormattedMean(options.data)
    const shouldRefreshRequestTime =
        options.reconciliationStatus ===
            TimeSeriesReconciliationStatus.StitchedChunks ||
        options.reconciliationStatus === TimeSeriesReconciliationStatus.CachedSlice
    const requestTimeStr = formatGiovanniUtcTimestamp(
        options.exportedAt ?? new Date()
    )

    const reconciledEntries: TimeSeriesCsvHeaderEntry[] = []

    for (const entry of header.entries) {
        switch (normalizeHeaderKey(entry.key)) {
            case RECONCILED_HEADER_KEY.BeginTime:
                reconciledEntries.push({
                    key: entry.key,
                    rawValue: firstRowTime ?? entry.rawValue,
                })
                break
            case RECONCILED_HEADER_KEY.EndTime:
                reconciledEntries.push({
                    key: entry.key,
                    rawValue: lastRowTime ?? entry.rawValue,
                })
                break
            case RECONCILED_HEADER_KEY.RequestTime:
                reconciledEntries.push({
                    key: entry.key,
                    rawValue: shouldRefreshRequestTime
                        ? requestTimeStr
                        : entry.rawValue,
                })
                break
            case RECONCILED_HEADER_KEY.Mean:
                if (formattedMean !== undefined) {
                    reconciledEntries.push({
                        key: entry.key,
                        rawValue: formattedMean,
                    })
                } else {
                    notes.push(
                        'Omitted header field "mean" because no numeric data values exist in the exported range.'
                    )
                }
                break
            case RECONCILED_HEADER_KEY.UserStartDate:
                reconciledEntries.push({
                    key: entry.key,
                    rawValue: requestedStartIso ?? entry.rawValue,
                })
                break
            case RECONCILED_HEADER_KEY.UserEndDate:
                reconciledEntries.push({
                    key: entry.key,
                    rawValue: requestedEndIso ?? entry.rawValue,
                })

                break
            case RECONCILED_HEADER_KEY.UrlToReproduceResults: {
                // Match up to the next delimiter (`&`, `"`, or `'`) so surrounding
                // RFC 4180 quotes and unrelated URL fragment params stay intact.
                let updatedUrl = entry.rawValue

                if (requestedStartIso) {
                    updatedUrl = updatedUrl.replace(
                        /([#&?]starttime=)[^&"']*/i,
                        `$1${requestedStartIso}`
                    )
                }

                if (requestedEndIso) {
                    updatedUrl = updatedUrl.replace(
                        /([#&?]endtime=)[^&"']*/i,
                        `$1${requestedEndIso}`
                    )
                }

                reconciledEntries.push({ key: entry.key, rawValue: updatedUrl })
                break
            }
            default:
                reconciledEntries.push(entry)
                break
        }
    }

    return {
        header: {
            ...header,
            entries: reconciledEntries,
        },
        notes,
    }
}

/**
 * Serializes a time series with its reconciled Cloud Giovanni header block,
 * optional blank separator, column header row, filtered ISO-8601 data rows,
 * and a trailing EOF newline.
 */
export function serializeTimeSeriesCsv(options: ReconcileTimeSeriesHeaderOptions): {
    csv: string
    notes: string[]
} {
    const { header, notes } = reconcileTimeSeriesHeader(options)

    const lines: string[] = header.entries.map(
        entry => `${entry.key},${entry.rawValue}`
    )

    if (header.entries.length > 0 && header.hasBlankLineBeforeData) {
        lines.push(header.separatorLine ?? '')
    }

    const rows = options.data.map(row => [row.timestamp, row.value])
    const tableCsv = serializeCsv(header.dataHeaders, rows)

    if (tableCsv.length > 0) {
        lines.push(tableCsv)
    }

    // `serializeCsv` intentionally omits a trailing newline; append EOF `\n` for exported files.
    const csv = lines.length > 0 ? `${lines.join('\n')}\n` : ''

    return { csv, notes }
}

/**
 * Builds a deterministic, path-safe `.csv` filename for a single time series
 * (`<variableId>_<location>_<start>_to_<end>.csv`).
 */
export function buildTimeSeriesCsvFilename(
    options: TimeSeriesFilenameOptions
): string {
    return buildTimeSeriesFilename(
        options,
        DEFAULT_CSV_FILENAME_PREFIX,
        CSV_EXTENSION
    )
}

/**
 * Builds a deterministic, path-safe `.zip` archive filename.
 * Uses `variableId` when a single variable is bundled with `CSV_Notes.txt`,
 * or falls back to `time-series` for multi-variable exports.
 */
export function buildTimeSeriesZipFilename(
    options: TimeSeriesFilenameOptions
): string {
    return buildTimeSeriesFilename(
        options,
        DEFAULT_ZIP_FILENAME_PREFIX,
        ZIP_EXTENSION
    )
}

/**
 * Serializes all requested time-series entries into ready-to-download file entries
 * and computes the archive filename. Appends `CSV_Notes.txt` only when at least one
 * series produced reconciliation caveats (e.g., omitted conflicting fields, legacy
 * cache reconstruction, or empty-data `mean` omission).
 *
 * Callers can apply a single universal rule on the result:
 * `files.length === 1` -> direct `.csv` download; `files.length > 1` -> `.zip`.
 */
export function buildTimeSeriesExportFiles(
    options: BuildTimeSeriesExportFilesOptions
): { files: ZipEntry[]; zipFilename: string } {
    const usedFilenames = new Set<string>()
    const files: ZipEntry[] = []
    const noteSections: string[] = []

    for (const entry of options.series) {
        const { variable } = entry
        const { csv, notes } = serializeTimeSeriesCsv({
            header: entry.timeSeries.header,
            metadata: entry.timeSeries.metadata,
            data: entry.data,
            reconciliationStatus: entry.reconciliationStatus,
            exportedAt: options.exportedAt,
            variableName:
                variable.dataFieldShortName ||
                variable.dataFieldAccessName ||
                variable.dataFieldId,
            requestedStartDate: options.startDate,
            requestedEndDate: options.endDate,
        })

        const baseFilename = buildTimeSeriesCsvFilename({
            variableId: variable.dataFieldId,
            location: options.location,
            startDate: options.startDate,
            endDate: options.endDate,
        })
        const filename = deduplicateFilename(baseFilename, usedFilenames)

        files.push({
            filename,
            content: csv,
            modifiedAt: options.exportedAt,
        })

        if (notes.length > 0) {
            noteSections.push(
                `${filename}:\n${notes.map(note => `- ${note}`).join('\n')}`
            )
        }
    }

    if (noteSections.length > 0) {
        files.push({
            filename: EXPORT_NOTES_FILENAME,
            content: `${noteSections.join('\n\n')}\n`,
            modifiedAt: options.exportedAt,
        })
    }

    const zipFilename = buildTimeSeriesZipFilename({
        variableId:
            options.series.length === 1
                ? options.series[0].variable.dataFieldId
                : undefined,
        location: options.location,
        startDate: options.startDate,
        endDate: options.endDate,
    })

    return { files, zipFilename }
}
// ============================================================================
// Internal helpers
// ============================================================================

type InvariantField = {
    key: string
    normalized: string
    rawValue?: string
}

function normalizeHeaderKey(key: string): string {
    return key.trim().toLowerCase()
}

function isReconciledHeaderKey(key: string): boolean {
    return RECONCILED_HEADER_KEYS.has(normalizeHeaderKey(key))
}

/**
 * Strips surrounding RFC 4180 quotes (and unescapes `""` -> `"`) from a raw
 * header value so `metadata[key]` holds a clean string while `header.entries`
 * retains the server's exact `rawValue` for re-serialization.
 */
function unquoteCsvHeaderValue(rawValue: string): string {
    const trimmed = rawValue.trim()
    const isLongEnough = trimmed.length >= 2
    const hasQuoteStart = trimmed.startsWith('"')
    const hasQuoteEnd = trimmed.endsWith('"')

    return isLongEnough && hasQuoteStart && hasQuoteEnd
        ? trimmed.slice(1, -1).replaceAll('""', '"')
        : trimmed
}

/**
 * Collects invariant (non-window-derived) fields from a source's structured header
 * and/or legacy `metadata` map, keyed by lowercase header name so trivial casing
 * or quoting differences don't produce false conflicts.
 */
function extractInvariantFields(
    source: TimeSeriesHeaderSource
): Map<string, InvariantField> {
    const fields = new Map<string, InvariantField>()

    if (source.header) {
        for (const entry of source.header.entries) {
            if (isReconciledHeaderKey(entry.key)) {
                continue
            }

            const lowerKey = normalizeHeaderKey(entry.key)
            fields.set(lowerKey, {
                key: entry.key,
                normalized: unquoteCsvHeaderValue(entry.rawValue),
                rawValue: entry.rawValue,
            })
        }
    }

    if (source.metadata) {
        for (const [key, value] of Object.entries(source.metadata)) {
            if (value === undefined || isReconciledHeaderKey(key)) {
                continue
            }

            const lowerKey = normalizeHeaderKey(key)
            if (!fields.has(lowerKey)) {
                fields.set(lowerKey, {
                    key,
                    normalized: unquoteCsvHeaderValue(String(value)),
                })
            }
        }
    }

    return fields
}

function recordConflictValue(
    conflicts: Map<string, TimeSeriesHeaderConflict>,
    lowerKey: string,
    displayKey: string,
    value: string
): void {
    const existing = conflicts.get(lowerKey)
    if (!existing) {
        conflicts.set(lowerKey, { key: displayKey, values: [value] })

        return
    }

    if (!existing.values.includes(value)) {
        existing.values.push(value)
    }
}

function deleteMetadataKeyCaseInsensitive(
    metadata: Partial<TimeSeriesMetadata>,
    lowerKey: string
): void {
    for (const key of Object.keys(metadata)) {
        if (normalizeHeaderKey(key) === lowerKey) {
            delete metadata[key]
        }
    }
}

function hasUsableHeaderSource(source?: TimeSeriesHeaderSource): boolean {
    if (!source) {
        return false
    }
    const hasHeader = Boolean(source.header)
    const hasMetadata = Boolean(
        source.metadata && Object.keys(source.metadata).length > 0
    )
    return hasHeader || hasMetadata
}

function cloneHeader(header?: TimeSeriesCsvHeader): TimeSeriesCsvHeader | undefined {
    if (!header) {
        return undefined
    }
    return {
        entries: header.entries.map(entry => ({ ...entry })),
        hasBlankLineBeforeData: header.hasBlankLineBeforeData,
        ...(header.separatorLine !== undefined
            ? { separatorLine: header.separatorLine }
            : {}),
        dataHeaders: [...header.dataHeaders],
        ...(header.omittedKeys?.length
            ? { omittedKeys: [...header.omittedKeys] }
            : {}),
        ...(header.omittedConflicts?.length
            ? {
                  omittedConflicts: header.omittedConflicts.map(conflict => ({
                      key: conflict.key,
                      values: [...conflict.values],
                  })),
              }
            : {}),
    }
}

/** Formats a UTC `Date` as `YYYY-MM-DD HH:mm:ss` to match Cloud Giovanni's Python `%Y-%m-%d %H:%M:%S`. */
function formatGiovanniUtcTimestamp(date: Date): string {
    return date.toISOString().slice(0, 19).replace('T', ' ')
}

/** Parses an ISO row timestamp into Cloud Giovanni UTC format, returning `undefined` for missing or invalid dates. */
function formatRowTimestamp(timestamp: string | undefined): string | undefined {
    if (!timestamp) {
        return undefined
    }
    const parsed = new Date(timestamp)
    return Number.isNaN(parsed.getTime())
        ? undefined
        : formatGiovanniUtcTimestamp(parsed)
}

/**
 * Computes the arithmetic mean over finite numeric row values, formatted to match
 * Cloud Giovanni's Python `f"{val:.4e}"` (e.g., `2.0000e-01`). Returns `undefined`
 * when no numeric values exist so callers can omit the `mean` header field.
 */
function computeFormattedMean(data: TimeSeriesDataRow[]): string | undefined {
    let sum = 0
    let count = 0

    for (const row of data) {
        // Guard before Number(): in JS, `Number('')` and `Number('   ')` evaluate to 0.
        if (row.value.trim() === '') {
            continue
        }

        const value = Number(row.value)

        if (!Number.isFinite(value)) {
            continue
        }

        sum += value
        count += 1
    }

    if (count === 0) {
        return undefined
    }

    const mean = sum / count

    // JS `.toExponential(4)` emits 1-digit exponents (`e-1`); pad to 2 digits (`e-01`)
    // to match Python's `f"{val:.4e}"` format verbatim.
    return mean.toExponential(4).replace(/e([+-])(\d)$/, 'e$10$2')
}

/**
 * Formats a requested start/end date string as UTC `YYYY-MM-DDTHH:mm:ssZ` (no
 * milliseconds) to match Harmony GAS and Classic G4 headers. When `defaultEndOfDay`
 * is true and `dateStr` lacks a time component, clamps to `23:59:59Z`.
 */
function formatIsoUtcSeconds(
    dateStr: string | undefined,
    defaultEndOfDay: boolean
): string | undefined {
    if (!dateStr) {
        return
    }

    const hasTime = /T\d{2}:\d{2}/.test(dateStr)
    const date = getUTCDate(dateStr, defaultEndOfDay && !hasTime)

    if (Number.isNaN(date.getTime())) {
        return
    }

    return `${date.toISOString().slice(0, 19)}Z`
}

/**
 * Replaces commas, whitespace, and OS/ZIP path-unsafe characters with `_` so
 * generated filenames never create unintended subdirectories inside a `.zip`.
 */
function sanitizeFilenameSegment(value: string): string {
    return value.replace(/[,/\\:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '')
}

/**
 * Normalizes ISO (`2019-01-01T06:00:00Z`) and US slash (`01/01/2009`) dates to
 * `YYYY-MM-DD` without relying on local-timezone `Date` parsing for slash dates.
 */
function formatFilenameDate(dateStr: string): string {
    const trimmed = dateStr.trim()

    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
        return trimmed.slice(0, 10)
    }

    const slashMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed)
    if (slashMatch) {
        const [, month, day, year] = slashMatch
        return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
    }

    const parsed = new Date(trimmed)
    return Number.isNaN(parsed.getTime())
        ? sanitizeFilenameSegment(trimmed)
        : parsed.toISOString().slice(0, 10)
}

/**
 * Shared stem builder for `.csv` and `.zip` filenames.
 * Falls back to `defaultPrefix` when `variableId` is omitted or sanitizes to empty,
 * and includes `<start>_to_<end>` only when both date boundaries are provided.
 */
function buildTimeSeriesFilename(
    options: TimeSeriesFilenameOptions,
    defaultPrefix: string,
    extension: string
): string {
    const prefix = sanitizeFilenameSegment(options.variableId ?? '') || defaultPrefix
    const location = sanitizeFilenameSegment(options.location ?? '')
    const dateRange =
        options.startDate && options.endDate
            ? `${formatFilenameDate(options.startDate)}_to_${formatFilenameDate(options.endDate)}`
            : ''

    return [prefix, location, dateRange].filter(Boolean).join('_').concat(extension)
}

/**
 * Ensures `filename` is unique within `usedFilenames`, inserting `_2`, `_3`, ...
 * before `.csv` on collisions and recording the claimed name in `usedFilenames`.
 */
function deduplicateFilename(filename: string, usedFilenames: Set<string>): string {
    if (!usedFilenames.has(filename)) {
        usedFilenames.add(filename)
        return filename
    }

    const stem = filename.endsWith(CSV_EXTENSION)
        ? filename.slice(0, -CSV_EXTENSION.length)
        : filename
    const ext = filename.endsWith(CSV_EXTENSION) ? CSV_EXTENSION : ''

    let suffix = 2
    let candidate = `${stem}_${suffix}${ext}`
    while (usedFilenames.has(candidate)) {
        suffix += 1
        candidate = `${stem}_${suffix}${ext}`
    }

    usedFilenames.add(candidate)
    return candidate
}
