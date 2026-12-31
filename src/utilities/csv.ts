// Omit `/g` so `.test()` stays stateless across calls (`/g` mutates `lastIndex`).
const REQUIRES_ESCAPING = /[",\n\r]/

/**
 * Formats a single value as an RFC 4180 CSV cell.
 * `null` and `undefined` serialize to `''`; `Date` instances serialize as UTC ISO-8601;
 * values containing `,`, `"`, `\n`, or `\r` are quoted with internal quotes doubled.
 */
export function escapeCsvCell(value: unknown): string {
    if (value === undefined || value === null) {
        return ''
    }

    // Intentional short-circuit eval for String, the most common input
    let stringValue =
        typeof value === 'string'
            ? value
            : value instanceof Date
              ? value.toISOString()
              : String(value)

    if (REQUIRES_ESCAPING.test(stringValue)) {
        stringValue = `"${stringValue.replaceAll(`"`, `""`)}"`
    }

    return stringValue
}

/**
 * Joins one row's escaped cells with `,` without allocating an intermediate
 * mapped array, avoiding per-row GC churn on large exports.
 */
function serializeCsvRow(row: readonly unknown[]): string {
    const length = row.length
    if (length === 0) {
        return ''
    }

    let line = escapeCsvCell(row[0])
    for (let col = 1; col < length; col++) {
        line += `,${escapeCsvCell(row[col])}`
    }

    return line
}

/**
 * Serializes column headers and rows into an LF-delimited RFC 4180 CSV string
 * with no trailing newline. Returns `''` when `headers` is empty.
 */
export function serializeCsv(
    headers: readonly string[],
    rows: readonly (readonly unknown[])[]
): string {
    if (headers.length === 0) {
        return ''
    }

    // Literal + push keeps `lines` PACKED_ELEMENTS in V8 and avoids an extra spread copy.
    const lines: string[] = [serializeCsvRow(headers)]

    for (let i = 0; i < rows.length; i++) {
        lines.push(serializeCsvRow(rows[i]))
    }

    return lines.join('\n')
}

/**
 * Triggers a browser file download for `blob` under `filename`.
 * Always removes the temporary anchor and revokes the object URL—even if
 * clicking throws—so export blobs are not leaked in memory.
 */
export function downloadBlobFile(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob)
    const link = globalThis.document.createElement('a')
    try {
        link.href = url
        link.download = filename

        // Mount briefly before clicking; some browsers ignore clicks on detached anchors.
        globalThis.document.body.insertAdjacentElement('beforeend', link)

        link.click()
    } finally {
        link.remove()

        URL.revokeObjectURL(url)
    }
}

/**
 * Triggers a UTF-8 `.csv` browser download for `csv`.
 * No-ops when `csv` is empty and appends `.csv` to `filename` only if missing.
 */
export function downloadCsvFile(csv: string, filename = 'export.csv'): void {
    if (!csv) {
        return
    }

    if (!filename.endsWith(`.csv`)) {
        filename += `.csv`
    }

    // Blob expects a sequence of chunks (`BlobPart[]`), UTF-8-encoding string parts natively.
    downloadBlobFile(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), filename)
}
