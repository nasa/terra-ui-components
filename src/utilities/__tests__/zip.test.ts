import { expect } from '@open-wc/testing'
import sinon from 'sinon'
import { createZipBlob, downloadZipFile } from '../zip.js'

const textDecoder = new TextDecoder()

interface ParsedZipEntry {
    filename: string
    method: number
    crc32: number
    compressedSize: number
    uncompressedSize: number
    content: Uint8Array
}

/**
 * Minimal ZIP reader used by tests to verify archive structure from EOCD ->
 * Central Directory -> Local File Headers and round-trip decompress payloads.
 */
async function readZipEntries(blob: Blob): Promise<ParsedZipEntry[]> {
    const bytes = new Uint8Array(await blob.arrayBuffer())
    const view = new DataView(bytes.buffer)

    const eocdOffset = bytes.byteLength - 22
    expect(view.getUint32(eocdOffset, true)).to.equal(0x06054b50)

    const entryCount = view.getUint16(eocdOffset + 10, true)
    const centralDirOffset = view.getUint32(eocdOffset + 16, true)

    const parsed: ParsedZipEntry[] = []
    let cursor = centralDirOffset

    for (let i = 0; i < entryCount; i++) {
        expect(view.getUint32(cursor, true)).to.equal(0x02014b50)

        const method = view.getUint16(cursor + 10, true)
        const crc32 = view.getUint32(cursor + 16, true)
        const compressedSize = view.getUint32(cursor + 20, true)
        const uncompressedSize = view.getUint32(cursor + 24, true)
        const nameLength = view.getUint16(cursor + 28, true)
        const extraLength = view.getUint16(cursor + 30, true)
        const commentLength = view.getUint16(cursor + 32, true)
        const localHeaderOffset = view.getUint32(cursor + 42, true)

        const filename = textDecoder.decode(
            bytes.subarray(cursor + 46, cursor + 46 + nameLength)
        )

        // Verify matching Local File Header and extract payload
        expect(view.getUint32(localHeaderOffset, true)).to.equal(0x04034b50)
        const localNameLength = view.getUint16(localHeaderOffset + 26, true)
        const localExtraLength = view.getUint16(localHeaderOffset + 28, true)
        const payloadStart =
            localHeaderOffset + 30 + localNameLength + localExtraLength
        const rawPayload = bytes.subarray(payloadStart, payloadStart + compressedSize)

        let content: Uint8Array
        if (method === 0) {
            content = rawPayload
        } else if (method === 8) {
            const decompressedStream = new Blob([new Uint8Array(rawPayload)])
                .stream()
                .pipeThrough(new DecompressionStream('deflate-raw'))
            content = new Uint8Array(
                await new Response(decompressedStream).arrayBuffer()
            )
        } else {
            throw new Error(`Unexpected ZIP compression method: ${method}`)
        }

        parsed.push({
            filename,
            method,
            crc32,
            compressedSize,
            uncompressedSize,
            content,
        })

        cursor += 46 + nameLength + extraLength + commentLength
    }

    return parsed
}

describe('zip utilities', () => {
    afterEach(() => {
        sinon.restore()
    })

    describe('createZipBlob — empty archive', () => {
        it('returns a valid 22-byte application/zip Blob containing an empty EOCD record', async () => {
            const blob = await createZipBlob([])

            expect(blob).to.be.instanceOf(Blob)
            expect(blob.type).to.equal('application/zip')

            const buffer = await blob.arrayBuffer()
            expect(buffer.byteLength).to.equal(22)

            const view = new DataView(buffer)
            expect(view.getUint32(0, true)).to.equal(0x06054b50)
            expect(view.getUint16(4, true)).to.equal(0)
            expect(view.getUint16(6, true)).to.equal(0)
            expect(view.getUint16(8, true)).to.equal(0)
            expect(view.getUint16(10, true)).to.equal(0)
            expect(view.getUint32(12, true)).to.equal(0)
            expect(view.getUint32(16, true)).to.equal(0)
            expect(view.getUint16(20, true)).to.equal(0)
        })
    })

    describe('createZipBlob — single uncompressed entry (STORE)', () => {
        it('writes valid Local Header, payload, Central Directory, and EOCD with CRC-32 and UTC DOS timestamp', async () => {
            const modifiedAt = new Date(Date.UTC(2026, 2, 15, 14, 30, 10))
            const blob = await createZipBlob([
                {
                    filename: 'check.txt',
                    content: '123456789',
                    modifiedAt,
                },
            ])

            const bytes = new Uint8Array(await blob.arrayBuffer())
            const view = new DataView(bytes.buffer)

            const expectedDosTime = (14 << 11) | (30 << 5) | Math.floor(10 / 2)
            const expectedDosDate = ((2026 - 1980) << 9) | (3 << 5) | 15
            // Standard IEEE 802.3 CRC-32 check vector for ASCII "123456789"
            const expectedCrc32 = 0xcbf43926

            // Local File Header (30 bytes + 9-byte filename = 39 bytes)
            expect(view.getUint32(0, true)).to.equal(0x04034b50)
            expect(view.getUint16(4, true)).to.equal(20)
            expect(view.getUint16(6, true)).to.equal(0x0800)
            expect(view.getUint16(8, true)).to.equal(0)
            expect(view.getUint16(10, true)).to.equal(expectedDosTime)
            expect(view.getUint16(12, true)).to.equal(expectedDosDate)
            expect(view.getUint32(14, true)).to.equal(expectedCrc32)
            expect(view.getUint32(18, true)).to.equal(9)
            expect(view.getUint32(22, true)).to.equal(9)
            expect(view.getUint16(26, true)).to.equal(9)
            expect(view.getUint16(28, true)).to.equal(0)
            expect(textDecoder.decode(bytes.subarray(30, 39))).to.equal('check.txt')
            expect(textDecoder.decode(bytes.subarray(39, 48))).to.equal('123456789')

            // Central Directory File Header starts at byte 48 (46 + 9 = 55 bytes)
            const cdOffset = 48
            expect(view.getUint32(cdOffset, true)).to.equal(0x02014b50)
            expect(view.getUint16(cdOffset + 4, true)).to.equal(20)
            expect(view.getUint16(cdOffset + 6, true)).to.equal(20)
            expect(view.getUint16(cdOffset + 8, true)).to.equal(0x0800)
            expect(view.getUint16(cdOffset + 10, true)).to.equal(0)
            expect(view.getUint16(cdOffset + 12, true)).to.equal(expectedDosTime)
            expect(view.getUint16(cdOffset + 14, true)).to.equal(expectedDosDate)
            expect(view.getUint32(cdOffset + 16, true)).to.equal(expectedCrc32)
            expect(view.getUint32(cdOffset + 20, true)).to.equal(9)
            expect(view.getUint32(cdOffset + 24, true)).to.equal(9)
            expect(view.getUint16(cdOffset + 28, true)).to.equal(9)
            expect(view.getUint32(cdOffset + 42, true)).to.equal(0)
            expect(
                textDecoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 55))
            ).to.equal('check.txt')

            // End of Central Directory starts at byte 103 (22 bytes)
            const eocdOffset = cdOffset + 55
            expect(bytes.byteLength).to.equal(eocdOffset + 22)
            expect(view.getUint32(eocdOffset, true)).to.equal(0x06054b50)
            expect(view.getUint16(eocdOffset + 8, true)).to.equal(1)
            expect(view.getUint16(eocdOffset + 10, true)).to.equal(1)
            expect(view.getUint32(eocdOffset + 12, true)).to.equal(55)
            expect(view.getUint32(eocdOffset + 16, true)).to.equal(cdOffset)
        })

        it('stores raw Uint8Array binary content unmodified', async () => {
            const payload = new Uint8Array([0x00, 0xff, 0x10, 0x20])
            const blob = await createZipBlob([
                { filename: 'raw.bin', content: payload },
            ])

            const entries = await readZipEntries(blob)
            expect(entries).to.have.length(1)
            expect(entries[0].filename).to.equal('raw.bin')
            expect(Array.from(entries[0].content)).to.deep.equal([
                0x00, 0xff, 0x10, 0x20,
            ])
        })
    })

    describe('createZipBlob — compression, STORE fallback, and multi-entry archives', () => {
        it('compresses repetitive CSV payloads with DEFLATE and round-trips cleanly', async () => {
            const rows = Array.from(
                { length: 200 },
                (_, i) =>
                    `2026-01-01T00:${String(i % 60).padStart(2, '0')}:00.000Z,0.1234`
            ).join('\n')
            const csv = `Timestamp (UTC),Data\n${rows}\n`

            const blob = await createZipBlob([
                { filename: 'series.csv', content: csv },
            ])
            const entries = await readZipEntries(blob)

            expect(entries).to.have.length(1)
            expect(entries[0].filename).to.equal('series.csv')
            expect(entries[0].method).to.equal(8) // DEFLATE
            expect(entries[0].compressedSize).to.be.lessThan(
                entries[0].uncompressedSize
            )
            expect(textDecoder.decode(entries[0].content)).to.equal(csv)
        })

        it('falls back to STORE when CompressionStream is unavailable', async () => {
            const originalCompressionStream = globalThis.CompressionStream
            Object.defineProperty(globalThis, 'CompressionStream', {
                value: undefined,
                configurable: true,
                writable: true,
            })

            try {
                const csv = 'Timestamp (UTC),Data\n'.repeat(50)
                const blob = await createZipBlob([
                    { filename: 'fallback.csv', content: csv },
                ])
                const entries = await readZipEntries(blob)

                expect(entries).to.have.length(1)
                expect(entries[0].method).to.equal(0) // STORE
                expect(entries[0].compressedSize).to.equal(
                    entries[0].uncompressedSize
                )
                expect(textDecoder.decode(entries[0].content)).to.equal(csv)
            } finally {
                Object.defineProperty(globalThis, 'CompressionStream', {
                    value: originalCompressionStream,
                    configurable: true,
                    writable: true,
                })
            }
        })

        it('bundles multiple entries including UTF-8 filenames and preserves every payload', async () => {
            const csv1 =
                'Timestamp (UTC),Data\n2026-01-01T00:00:00.000Z,1.5\n'.repeat(20)
            const csv2 = 'time,mean_temp\n2026-01-01T00:00:00.000Z,22.5\n'.repeat(20)
            const notes = 'Omitted conflicting header field: unit\n'

            const blob = await createZipBlob([
                { filename: 'precip.csv', content: csv1 },
                { filename: 'temp_°C.csv', content: csv2 },
                { filename: 'CSV_Notes.txt', content: notes },
            ])

            const entries = await readZipEntries(blob)
            expect(entries.map(e => e.filename)).to.deep.equal([
                'precip.csv',
                'temp_°C.csv',
                'CSV_Notes.txt',
            ])
            expect(textDecoder.decode(entries[0].content)).to.equal(csv1)
            expect(textDecoder.decode(entries[1].content)).to.equal(csv2)
            expect(textDecoder.decode(entries[2].content)).to.equal(notes)
        })
    })

    describe('downloadZipFile', () => {
        it('no-ops when entries are empty', async () => {
            const createUrlStub = sinon.stub(URL, 'createObjectURL')

            await downloadZipFile([])

            expect(createUrlStub.called).to.be.false
        })

        it('appends .zip extension if missing and delegates download cleanup', async () => {
            const createUrlStub = sinon
                .stub(URL, 'createObjectURL')
                .returns('blob:test-zip')
            const revokeUrlStub = sinon.stub(URL, 'revokeObjectURL')
            const clickedAnchors: HTMLAnchorElement[] = []
            sinon.stub(HTMLAnchorElement.prototype, 'click').callsFake(function (
                this: HTMLAnchorElement
            ) {
                clickedAnchors.push(this)
            })

            await downloadZipFile(
                [{ filename: 'a.csv', content: 'x,y\n1,2\n' }],
                'time-series-export'
            )

            expect(createUrlStub.calledOnce).to.be.true
            const createdBlob = createUrlStub.firstCall.args[0] as Blob
            expect(createdBlob.type).to.equal('application/zip')
            expect(clickedAnchors[0].download).to.equal('time-series-export.zip')
            expect(clickedAnchors[0].isConnected).to.be.false
            expect(revokeUrlStub.calledOnceWithExactly('blob:test-zip')).to.be.true

            await downloadZipFile(
                [{ filename: 'a.csv', content: 'x,y\n1,2\n' }],
                'already.zip'
            )
            expect(clickedAnchors[1].download).to.equal('already.zip')
        })
    })
})
