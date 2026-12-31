import { expect } from '@open-wc/testing'
import sinon from 'sinon'
import {
    downloadBlobFile,
    downloadCsvFile,
    escapeCsvCell,
    serializeCsv,
} from '../csv.js'

describe('csv utilities', () => {
    afterEach(() => {
        sinon.restore()
    })
    describe('escapeCsvCell', () => {
        it('converts null and undefined to empty strings', () => {
            expect(escapeCsvCell(null)).to.equal('')
            expect(escapeCsvCell(undefined)).to.equal('')
        })

        it('serializes numbers, booleans, and Dates', () => {
            expect(escapeCsvCell(0)).to.equal('0')
            expect(escapeCsvCell(false)).to.equal('false')
            expect(escapeCsvCell(new Date('2026-01-01T00:00:00.000Z'))).to.equal(
                '2026-01-01T00:00:00.000Z'
            )
        })

        it('quotes and escapes cells containing commas, quotes, or newlines per RFC 4180', () => {
            expect(escapeCsvCell('Temp, Surface')).to.equal('"Temp, Surface"')
            expect(escapeCsvCell('Say "hi"')).to.equal('"Say ""hi"""')
            expect(escapeCsvCell('line1\nline2')).to.equal('"line1\nline2"')
            expect(escapeCsvCell('line1\r\nline2')).to.equal('"line1\r\nline2"')
        })
    })

    describe('serializeCsv', () => {
        it('returns empty string when headers are empty', () => {
            expect(serializeCsv([], [[1, 2]])).to.equal('')
        })

        it('serializes headers and rows with escaped cells', () => {
            const csv = serializeCsv(
                ['x', 'Temp, "Surface"'],
                [
                    [1, 10],
                    [2, null],
                ]
            )

            expect(csv).to.equal('x,"Temp, ""Surface"""\n1,10\n2,')
        })

        it('returns only the header line when rows are empty', () => {
            expect(serializeCsv(['Timestamp (UTC)', 'Data'], [])).to.equal(
                'Timestamp (UTC),Data'
            )
        })
    })

    describe('downloadBlobFile', () => {
        it('triggers a download with the given filename and cleans up anchor and object URL', () => {
            const createUrlStub = sinon
                .stub(URL, 'createObjectURL')
                .returns('blob:test-file')
            const revokeUrlStub = sinon.stub(URL, 'revokeObjectURL')
            let clickedAnchor: HTMLAnchorElement | undefined
            let wasConnectedDuringClick = false
            const clickStub = sinon
                .stub(HTMLAnchorElement.prototype, 'click')
                .callsFake(function (this: HTMLAnchorElement) {
                    clickedAnchor = this
                    wasConnectedDuringClick = this.isConnected
                })

            const blob = new Blob(['hello'], { type: 'text/plain' })
            downloadBlobFile(blob, 'notes.txt')

            expect(createUrlStub.calledOnceWithExactly(blob)).to.be.true
            expect(clickStub.calledOnce).to.be.true
            expect(wasConnectedDuringClick).to.be.true
            expect(clickedAnchor?.href).to.equal('blob:test-file')
            expect(clickedAnchor?.download).to.equal('notes.txt')
            expect(clickedAnchor?.isConnected).to.be.false
            expect(revokeUrlStub.calledOnceWithExactly('blob:test-file')).to.be.true
        })

        it('still removes the anchor and revokes the object URL if click throws', () => {
            sinon.stub(URL, 'createObjectURL').returns('blob:failing-file')
            const revokeUrlStub = sinon.stub(URL, 'revokeObjectURL')
            let clickedAnchor: HTMLAnchorElement | undefined
            sinon.stub(HTMLAnchorElement.prototype, 'click').callsFake(function (
                this: HTMLAnchorElement
            ) {
                clickedAnchor = this
                throw new Error('click blocked')
            })

            const blob = new Blob(['hello'], { type: 'text/plain' })
            expect(() => downloadBlobFile(blob, 'notes.txt')).to.throw(
                'click blocked'
            )

            expect(clickedAnchor).to.exist
            expect(clickedAnchor?.isConnected).to.be.false
            expect(revokeUrlStub.calledOnceWithExactly('blob:failing-file')).to.be
                .true
        })
    })

    describe('downloadCsvFile', () => {
        it('no-ops when csv is empty', () => {
            const createUrlStub = sinon.stub(URL, 'createObjectURL')

            downloadCsvFile('')

            expect(createUrlStub.called).to.be.false
        })

        it('appends .csv extension if missing and cleans up link and object URL', () => {
            const createUrlStub = sinon
                .stub(URL, 'createObjectURL')
                .returns('blob:test-csv')
            const revokeUrlStub = sinon.stub(URL, 'revokeObjectURL')
            const clickedAnchors: HTMLAnchorElement[] = []
            const clickStub = sinon
                .stub(HTMLAnchorElement.prototype, 'click')
                .callsFake(function (this: HTMLAnchorElement) {
                    clickedAnchors.push(this)
                })

            downloadCsvFile('a,b\n1,2', 'observations')

            expect(createUrlStub.calledOnce).to.be.true
            const createdBlob = createUrlStub.firstCall.args[0] as Blob
            expect(createdBlob.type).to.equal('text/csv;charset=utf-8;')
            expect(clickStub.calledOnce).to.be.true
            expect(clickedAnchors[0].download).to.equal('observations.csv')
            expect(clickedAnchors[0].isConnected).to.be.false
            expect(revokeUrlStub.calledOnceWithExactly('blob:test-csv')).to.be.true

            downloadCsvFile('a,b\n1,2', 'already.csv')
            expect(clickedAnchors[1].download).to.equal('already.csv')
        })
    })
})
