/**
 * Escapes a single CSV value per RFC 4180, converting `null`/`undefined` to `''`
 * and `Date` instances to ISO-8601 strings.
 */
export function escapeCsvCell(value: unknown): string {
    if (value === null || value === undefined) {
        return ''
    }

    const str = value instanceof Date ? value.toISOString() : String(value)
    if (/[",\n\r]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`
    }

    return str
}

/**
 * Serializes column headers and data rows into an RFC 4180 CSV string.
 * Returns `''` when `headers` is empty.
 */
export function serializeCsv(
    headers: readonly string[],
    rows: readonly (readonly unknown[])[]
): string {
    if (headers.length === 0) {
        return ''
    }

    const headerLine = headers.map(escapeCsvCell).join(',')
    const rowLines = rows.map(row => row.map(escapeCsvCell).join(','))
    return [headerLine, ...rowLines].join('\n')
}

/**
 * Triggers a browser download of `csv` as a `.csv` file.
 * No-ops when `csv` is empty and ensures a `.csv` extension on `filename`.
 */
export function downloadCsvFile(csv: string, filename = 'export.csv'): void {
    if (!csv) {
        return
    }

    const resolvedName = filename.endsWith('.csv') ? filename : `${filename}.csv`
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')

    try {
        link.href = url
        link.download = resolvedName
        document.body.appendChild(link)
        link.click()
    } finally {
        link.remove()
        URL.revokeObjectURL(url)
    }
}
