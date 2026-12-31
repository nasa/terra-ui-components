/**
 * Dependency-free browser ZIP archive builder for bundling multi-file exports
 * (e.g., multi-variable time-series CSVs and `CSV_Notes.txt`) without adding
 * a third-party runtime dependency.
 *
 * ## Format Reference
 * Implements the standard `.zip` specification — PKWARE's APPNOTE.TXT
 * (https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT). Section numbers
 * in comments below (e.g. §4.3.7, §4.3.16) refer to tables in that spec.
 * The "PK" signature bytes at the start of every header stand for Phil Katz,
 * creator of PKZIP.
 *
 * ## Archive Layout
 * A ZIP file is three contiguous sections concatenated in order:
 *
 *   [ Local File Header 1 ][ File 1 Payload ]
 *   [ Local File Header 2 ][ File 2 Payload ]
 *   ...
 *   [ Central Directory Header 1 ]  (repeats metadata + byte offset of Local Header 1)
 *   [ Central Directory Header 2 ]  (repeats metadata + byte offset of Local Header 2)
 *   ...
 *   [ End of Central Directory (22 bytes) ]  (at EOF; points to the Central Directory)
 *
 * Unzippers read the 22-byte EOCD at the end of the file to jump straight to the
 * Central Directory table of contents, then seek to each Local File Header to
 * extract individual files.
 *
 * ## Low-Level Conventions Used Below
 * - **Little-endian:** Multi-byte integers are stored least-significant byte first.
 *   `DataView.setUint16/32` defaults to big-endian, so we pass `LITTLE_ENDIAN = true`.
 * - **CRC-32 (IEEE 802.3):** 32-bit integrity checksum computed over each file's
 *   *uncompressed* bytes so unzippers can verify data integrity.
 * - **MS-DOS Date/Time:** Legacy bit-packed 16-bit date (years since 1980) and
 *   16-bit time (2-second resolution) required by ZIP headers.
 * - **Compression:** Uses native `CompressionStream('deflate-raw')` (method 8),
 *   falling back to uncompressed STORE (method 0) if unsupported or if deflating
 *   does not shrink a small payload.
 */

import { downloadBlobFile } from './csv.js'

export interface ZipEntry {
    /** Entry path/filename inside the archive (UTF-8 encoded). */
    filename: string
    /** File contents as a UTF-8 string or raw binary bytes. */
    content: string | Uint8Array
    /** Optional modification timestamp stored as UTC MS-DOS date/time. Defaults to now. */
    modifiedAt?: Date
}

// PKWARE APPNOTE §4.4.1 requires little-endian byte order for all multi-byte integers;
// DataView defaults to big-endian unless `true` is passed explicitly.
const LITTLE_ENDIAN = true

// Header signatures written little-endian so the first two bytes spell ASCII "PK".
const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50 // "PK\x03\x04" (§4.3.7)
const CENTRAL_DIR_HEADER_SIGNATURE = 0x02014b50 // "PK\x01\x02" (§4.3.12)
const EOCD_SIGNATURE = 0x06054b50 // "PK\x05\x06" (§4.3.16)

// Fixed byte widths of each header before any variable-length filename bytes.
const LOCAL_FILE_HEADER_BASE_LENGTH = 30
const CENTRAL_DIR_HEADER_BASE_LENGTH = 46
const EOCD_BYTE_LENGTH = 22

// ZIP 2.0 (encoded as 20) is the minimum version supporting DEFLATE compression.
const ZIP_VERSION = 20
// General-purpose bit flag bit 11 signals UTF-8 encoded filenames (APPNOTE Appendix D).
const UTF8_FILENAME_FLAG = 0x0800
// Compression method IDs (§4.4.5).
const COMPRESSION_STORE = 0
const COMPRESSION_DEFLATE = 8
// Reflected IEEE 802.3 CRC-32 polynomial (standard Ethernet / GZIP / ZIP polynomial).
const CRC32_POLYNOMIAL = 0xedb88320

const textEncoder = new TextEncoder()

/**
 * Precomputes the 256-entry IEEE 802.3 CRC-32 lookup table once at module load
 * so `crc32()` processes one byte per iteration instead of 8 bit-shifts per byte.
 */
function buildCrc32Table(): Uint32Array {
    const table = new Uint32Array(256)

    for (let i = 0; i < 256; i++) {
        let crc = i
        for (let bit = 0; bit < 8; bit++) {
            crc = crc & 1 ? CRC32_POLYNOMIAL ^ (crc >>> 1) : crc >>> 1
        }
        // `>>> 0` converts JS's signed 32-bit bitwise result to an unsigned 32-bit integer.
        table[i] = crc >>> 0
    }

    return table
}

const CRC32_TABLE = buildCrc32Table()

/**
 * Computes the unsigned IEEE 802.3 CRC-32 checksum over `bytes`.
 * Per APPNOTE §4.4.7, ZIP headers always store the CRC-32 of the *uncompressed* data.
 */
function crc32(bytes: Uint8Array): number {
    let crc = 0xffffffff

    for (let i = 0; i < bytes.length; i++) {
        crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
    }

    return (crc ^ 0xffffffff) >>> 0
}

/**
 * Packs a `Date` into MS-DOS 16-bit date and time fields (APPNOTE §4.4.6) using UTC
 * so archives are byte-for-byte deterministic across timezones.
 *
 * Bit layouts:
 * - `dosDate`: [15..9] years since 1980 | [8..5] month (1–12) | [4..0] day (1–31)
 * - `dosTime`: [15..11] hours (0–23)    | [10..5] minutes     | [4..0] seconds / 2
 */
function toDosDateTime(date: Date): { dosTime: number; dosDate: number } {
    const year = Math.max(date.getUTCFullYear() - 1980, 0)
    const month = date.getUTCMonth() + 1
    const day = date.getUTCDate()

    const hours = date.getUTCHours()
    const minutes = date.getUTCMinutes()
    const twoSecondUnits = Math.floor(date.getUTCSeconds() / 2)

    return {
        dosDate: (year << 9) | (month << 5) | day,
        dosTime: (hours << 11) | (minutes << 5) | twoSecondUnits,
    }
}

/**
 * Compresses `uncompressed` with raw DEFLATE (`CompressionStream('deflate-raw')`)
 * when available and strictly smaller than the original payload; otherwise falls
 * back to uncompressed STORE so tiny files never expand and unsupported runtimes
 * still produce valid archives.
 */
async function compressPayload(
    uncompressed: Uint8Array<ArrayBuffer>
): Promise<{ method: number; payload: Uint8Array<ArrayBuffer> }> {
    const stored = { method: COMPRESSION_STORE, payload: uncompressed }

    if (uncompressed.byteLength === 0 || typeof CompressionStream === 'undefined') {
        return stored
    }

    try {
        // Streaming through Blob.stream() + Response avoids manual writer/reader
        // backpressure deadlocks on payloads larger than the stream's 64 KB buffer.
        const compressedStream = new Blob([uncompressed])
            .stream()
            .pipeThrough(new CompressionStream('deflate-raw'))
        const compressed = new Uint8Array(
            await new Response(compressedStream).arrayBuffer()
        )

        return compressed.byteLength < uncompressed.byteLength
            ? { method: COMPRESSION_DEFLATE, payload: compressed }
            : stored
    } catch {
        // Fall back to STORE if the browser rejects 'deflate-raw'.
        return stored
    }
}

interface ZipEntryHeaderMeta {
    nameBytes: Uint8Array<ArrayBuffer>
    method: number
    dosTime: number
    dosDate: number
    crc: number
    compressedSize: number
    uncompressedSize: number
}

/**
 * Builds the per-file Local File Header (APPNOTE §4.3.7) that immediately
 * precedes each file's payload bytes inside the archive.
 */
function buildLocalFileHeader(meta: ZipEntryHeaderMeta): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(
        LOCAL_FILE_HEADER_BASE_LENGTH + meta.nameBytes.byteLength
    )
    const view = new DataView(bytes.buffer)

    view.setUint32(0, LOCAL_FILE_HEADER_SIGNATURE, LITTLE_ENDIAN)
    view.setUint16(4, ZIP_VERSION, LITTLE_ENDIAN) // version needed to extract
    view.setUint16(6, UTF8_FILENAME_FLAG, LITTLE_ENDIAN) // general-purpose bit flag
    view.setUint16(8, meta.method, LITTLE_ENDIAN) // compression method (0 or 8)
    view.setUint16(10, meta.dosTime, LITTLE_ENDIAN) // last mod file time
    view.setUint16(12, meta.dosDate, LITTLE_ENDIAN) // last mod file date
    view.setUint32(14, meta.crc, LITTLE_ENDIAN) // CRC-32 of uncompressed bytes
    view.setUint32(18, meta.compressedSize, LITTLE_ENDIAN) // compressed payload length
    view.setUint32(22, meta.uncompressedSize, LITTLE_ENDIAN) // uncompressed payload length
    view.setUint16(26, meta.nameBytes.byteLength, LITTLE_ENDIAN) // filename byte length
    view.setUint16(28, 0, LITTLE_ENDIAN) // extra field length
    bytes.set(meta.nameBytes, LOCAL_FILE_HEADER_BASE_LENGTH)

    return bytes
}

/**
 * Builds one Central Directory File Header (APPNOTE §4.3.12), repeating the
 * entry's metadata alongside the byte offset of its Local File Header.
 */
function buildCentralDirectoryHeader(
    meta: ZipEntryHeaderMeta,
    localHeaderOffset: number
): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(
        CENTRAL_DIR_HEADER_BASE_LENGTH + meta.nameBytes.byteLength
    )
    const view = new DataView(bytes.buffer)

    view.setUint32(0, CENTRAL_DIR_HEADER_SIGNATURE, LITTLE_ENDIAN)
    view.setUint16(4, ZIP_VERSION, LITTLE_ENDIAN) // version made by
    view.setUint16(6, ZIP_VERSION, LITTLE_ENDIAN) // version needed to extract
    view.setUint16(8, UTF8_FILENAME_FLAG, LITTLE_ENDIAN) // general-purpose bit flag
    view.setUint16(10, meta.method, LITTLE_ENDIAN) // compression method (0 or 8)
    view.setUint16(12, meta.dosTime, LITTLE_ENDIAN) // last mod file time
    view.setUint16(14, meta.dosDate, LITTLE_ENDIAN) // last mod file date
    view.setUint32(16, meta.crc, LITTLE_ENDIAN) // CRC-32 of uncompressed bytes
    view.setUint32(20, meta.compressedSize, LITTLE_ENDIAN) // compressed payload length
    view.setUint32(24, meta.uncompressedSize, LITTLE_ENDIAN) // uncompressed payload length
    view.setUint16(28, meta.nameBytes.byteLength, LITTLE_ENDIAN) // filename byte length
    // Offsets 30..41 (extra len, comment len, disk #, internal/external attrs) remain 0.
    view.setUint32(42, localHeaderOffset, LITTLE_ENDIAN) // byte offset of Local Header
    bytes.set(meta.nameBytes, CENTRAL_DIR_HEADER_BASE_LENGTH)

    return bytes
}

/**
 * Builds the 22-byte End of Central Directory (EOCD) record (PKWARE APPNOTE §4.3.16)
 * placed at the very end of a ZIP archive so unzippers can seek back 22 bytes from EOF
 * to locate the Central Directory table of contents.
 */
function buildEndOfCentralDirectory(
    entryCount: number,
    centralDirectorySize: number,
    centralDirectoryOffset: number
): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(EOCD_BYTE_LENGTH)
    // DataView writes multi-byte integers into the exact same underlying ArrayBuffer as `bytes`.
    const view = new DataView(bytes.buffer)

    view.setUint32(0, EOCD_SIGNATURE, LITTLE_ENDIAN)
    view.setUint16(4, 0, LITTLE_ENDIAN) // number of this disk
    view.setUint16(6, 0, LITTLE_ENDIAN) // disk where central directory starts
    view.setUint16(8, entryCount, LITTLE_ENDIAN) // entries on this disk
    view.setUint16(10, entryCount, LITTLE_ENDIAN) // total entries
    view.setUint32(12, centralDirectorySize, LITTLE_ENDIAN) // central directory size (bytes)
    view.setUint32(16, centralDirectoryOffset, LITTLE_ENDIAN) // central directory offset (bytes)
    view.setUint16(20, 0, LITTLE_ENDIAN) // archive comment length

    return bytes
}

/**
 * Bundles `entries` into a standard `application/zip` Blob.
 * Produces a valid empty archive (22-byte EOCD) when `entries` is empty.
 */
export async function createZipBlob(entries: ZipEntry[]): Promise<Blob> {
    const localParts: Uint8Array<ArrayBuffer>[] = []
    const centralParts: Uint8Array<ArrayBuffer>[] = []
    let localOffset = 0
    let centralDirectorySize = 0

    for (const entry of entries) {
        const nameBytes = new Uint8Array(textEncoder.encode(entry.filename))
        const uncompressed =
            typeof entry.content === 'string'
                ? new Uint8Array(textEncoder.encode(entry.content))
                : new Uint8Array(entry.content)

        const crc = crc32(uncompressed)
        const { dosTime, dosDate } = toDosDateTime(entry.modifiedAt ?? new Date())
        const { method, payload } = await compressPayload(uncompressed)

        const meta: ZipEntryHeaderMeta = {
            nameBytes,
            method,
            dosTime,
            dosDate,
            crc,
            compressedSize: payload.byteLength,
            uncompressedSize: uncompressed.byteLength,
        }

        const localHeader = buildLocalFileHeader(meta)
        const centralHeader = buildCentralDirectoryHeader(meta, localOffset)

        localParts.push(localHeader, payload)
        localOffset += localHeader.byteLength + payload.byteLength

        centralParts.push(centralHeader)
        centralDirectorySize += centralHeader.byteLength
    }

    const eocd = buildEndOfCentralDirectory(
        entries.length,
        centralDirectorySize,
        localOffset
    )

    // Blob concatenates all Uint8Array chunks natively without copying into a single JS buffer.
    return new Blob([...localParts, ...centralParts, eocd], {
        type: 'application/zip',
    })
}

/**
 * Bundles `entries` into a `.zip` archive and triggers a browser file download.
 * No-ops when `entries` is empty and appends `.zip` to `filename` only if missing.
 */
export async function downloadZipFile(
    entries: ZipEntry[],
    filename = 'export.zip'
): Promise<void> {
    if (entries.length === 0) {
        return
    }

    const resolvedName = filename.endsWith('.zip') ? filename : `${filename}.zip`
    const blob = await createZipBlob(entries)
    downloadBlobFile(blob, resolvedName)
}
