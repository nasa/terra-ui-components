import { expect } from '@open-wc/testing'
import sinon from 'sinon'
import { jsonArrayConverter, jsonObjectConverter } from '../converters.js'

describe('converters', () => {
    afterEach(() => {
        sinon.restore()
    })

    describe('jsonArrayConverter', () => {
        const fallback = ['default']
        const converter = jsonArrayConverter<string>(fallback, 'items', 'TestEl')
        const fromAttr = (val: string | null) => converter.fromAttribute!(val)

        it('returns fallback when attribute is null or empty', () => {
            expect(fromAttr(null)).to.equal(fallback)
            expect(fromAttr('')).to.equal(fallback)
        })

        it('parses a valid JSON array', () => {
            expect(fromAttr('["a", "b"]')).to.deep.equal(['a', 'b'])
        })

        it('warns and returns fallback when JSON is not an array', () => {
            const warnStub = sinon.stub(console, 'warn')

            expect(fromAttr('{"a": 1}')).to.equal(fallback)
            expect(fromAttr('42')).to.equal(fallback)
            expect(fromAttr('"str"')).to.equal(fallback)
            expect(warnStub.callCount).to.equal(3)
        })

        it('warns and returns fallback on malformed JSON syntax', () => {
            const warnStub = sinon.stub(console, 'warn')

            expect(fromAttr('[bad json')).to.equal(fallback)
            expect(warnStub.calledOnce).to.be.true
        })
    })

    describe('jsonObjectConverter', () => {
        const converter = jsonObjectConverter<{ a?: number }>('config', 'TestEl')
        const fromAttr = (val: string | null) => converter.fromAttribute!(val)

        it('returns undefined when attribute is null or empty', () => {
            expect(fromAttr(null)).to.be.undefined
            expect(fromAttr('')).to.be.undefined
        })

        it('parses a valid JSON plain object', () => {
            expect(fromAttr('{"a": 1}')).to.deep.equal({ a: 1 })
        })

        it('warns and returns undefined for arrays, null, and primitives', () => {
            const warnStub = sinon.stub(console, 'warn')

            expect(fromAttr('[1, 2]')).to.be.undefined
            expect(fromAttr('null')).to.be.undefined
            expect(fromAttr('123')).to.be.undefined
            expect(warnStub.callCount).to.equal(3)
        })

        it('warns and returns undefined on malformed JSON syntax', () => {
            const warnStub = sinon.stub(console, 'warn')

            expect(fromAttr('{bad')).to.be.undefined
            expect(warnStub.calledOnce).to.be.true
        })
    })
})
