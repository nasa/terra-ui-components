import type { Variable as CatalogVariable } from '../browse-variables/browse-variables.types.js'

export type Collection = string
export type Variable = string
export type StartDate = Date
export type EndDate = Date
export type Location = string

export type VariableDbEntry = TimeSeriesData & {
    variableEntryId: string
    startDate: string
    endDate: string
    /** unique key to identify unique record */
    key: string
    /** environment used when fetching the data */
    environment?: string
    /** timestamp when the data was cached */
    cachedAt: number
}

export type TimeSeriesData = {
    metadata: TimeSeriesMetadata
    data: TimeSeriesDataRow[]
    /**
     * Raw Cloud Giovanni CSV header preserved across caching and chunk stitching.
     * Optional so IndexedDB cache entries persisted before header capture remain valid.
     */
    header?: TimeSeriesCsvHeader
    /**
     * Provenance of the stored series (e.g., single response vs. stitched chunks).
     * Optional for backward compatibility with pre-existing IndexedDB cache entries.
     */
    reconciliationStatus?: TimeSeriesReconciliationStatus
}

export type TimeSeriesDataRow = {
    timestamp: string
    value: string
}

export type TimeSeriesMetadata = {
    prod_name: string
    param_short_name: string
    param_name: string
    unit: string
    begin_time: string
    end_time: string
    lat: number
    lon: number
    [key: string]: string | number
}

/**
 * A single header line from a Cloud Giovanni CSV response, split on its first comma.
 * Preserving `rawValue` verbatim (including quotes, spacing, and unquoted multi-comma
 * bounding boxes) lets us support Point `/timeseries`, Harmony GAS, and Classic G4
 * headers without re-encoding or truncating values.
 */
export type TimeSeriesCsvHeaderEntry = {
    /** Trimmed header label before the first comma (e.g., `prod_name`, `User Start Date:`). */
    key: string
    /** Unmodified substring after the first comma. */
    rawValue: string
}

/** Records an invariant header field dropped because stitched chunks returned conflicting values. */
export type TimeSeriesHeaderConflict = {
    key: string
    /** Distinct values observed across chunks; surfaced in `CSV_Notes.txt` on export. */
    values: string[]
}

/**
 * Structural representation of a Cloud Giovanni CSV header block.
 * Stored alongside `metadata` in IndexedDB so exported CSVs retain the server's
 * original field order, blank-line separator, and column header row.
 */
export type TimeSeriesCsvHeader = {
    entries: TimeSeriesCsvHeaderEntry[]
    /** Whether a separator line sat between the header block and the data column header row. */
    hasBlankLineBeforeData: boolean
    /**
     * Exact non-empty separator line emitted by the backend (e.g., `","` from
     * Harmony GAS's 2-column CSV writer). Omitted for standard empty blank lines
     * (`""`). Preserved verbatim so downstream `pandas.read_csv` (default
     * `skip_blank_lines=True`) and `csv.reader` scripts see identical row indices.
     */
    separatorLine?: string
    /** Trimmed column names from the data header row (e.g., `['Timestamp (UTC)', 'Data']`). */
    dataHeaders: string[]
    /**
     * Invariant keys dropped after a cross-chunk conflict. Persisted so subsequent
     * chunks or later cache extensions never re-introduce a previously conflicted field.
     */
    omittedKeys?: string[]
    /** Detailed conflict records paired with `omittedKeys` for `CSV_Notes.txt`. */
    omittedConflicts?: TimeSeriesHeaderConflict[]
}

/**
 * Tracks how a series's data window was assembled so CSV export knows whether
 * server-generated `Request_time` is still accurate or must be refreshed to export time.
 */
export const TimeSeriesReconciliationStatus = {
    /** Single unmodified server response; server `Request_time` is preserved. */
    SingleRequest: 'single_request',
    /** Full requested range served from cache without trimming or stitching. */
    CachedExact: 'cached_exact',
    /** Served from cache and sliced to a narrower requested date window. */
    CachedSlice: 'cached_slice',
    /** Merged across multiple fetched chunks and/or existing cached data. */
    StitchedChunks: 'stitched_chunks',
} as const

export type TimeSeriesReconciliationStatus =
    (typeof TimeSeriesReconciliationStatus)[keyof typeof TimeSeriesReconciliationStatus]

/** Per-variable payload handed from `<terra-time-series>` to `<terra-plot-toolbar>` for CSV/ZIP export. */
export type TimeSeriesExportSeries = {
    /** Catalog metadata used for filenames, fallback column headers, and export notes. */
    variable: CatalogVariable
    /** Underlying parsed or cached time series carrying `header` and `metadata`. */
    timeSeries: TimeSeriesData
    /** Filtered, range-scoped rows matching what is currently plotted. */
    data: TimeSeriesDataRow[]
    reconciliationStatus: TimeSeriesReconciliationStatus
}
