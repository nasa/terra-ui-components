import { expect } from '@open-wc/testing'
import sinon from 'sinon'
import { downloadCsvFile, escapeCsvCell, serializeCsv } from '../csv.js'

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
            const clickStub = sinon.stub(HTMLAnchorElement.prototype, 'click')
            const appendSpy = sinon.spy(document.body, 'appendChild')

            downloadCsvFile('a,b\n1,2', 'observations')

            expect(createUrlStub.calledOnce).to.be.true
            expect(clickStub.calledOnce).to.be.true
            const anchor = appendSpy.firstCall.args[0] as HTMLAnchorElement
            expect(anchor.download).to.equal('observations.csv')
            expect(anchor.isConnected).to.be.false
            expect(revokeUrlStub.calledOnceWithExactly('blob:test-csv')).to.be.true

            downloadCsvFile('a,b\n1,2', 'already.csv')
            const secondAnchor = appendSpy.secondCall.args[0] as HTMLAnchorElement
            expect(secondAnchor.download).to.equal('already.csv')
        })
    })
})
