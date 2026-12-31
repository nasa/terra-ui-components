import { expect } from '@open-wc/testing'
import sinon from 'sinon'
import { apiClient } from '../../lib/api.client.js'
import {
    getSpatialCapabilitiesForFormat,
    harmonyApi,
    isHarmonyUrl,
} from '../harmony.api.js'
import { allServices } from './fixtures/all-services.js'
import { giovanniAndNetcdf } from './fixtures/giovanni-and-netcdf-services.js'
import { onlyGiovanniServices } from './fixtures/only-giovanni-services.js'
import { onlyNetcdf } from './fixtures/only-netcdf-service.js'

describe('isHarmonyUrl', () => {
    it('returns true for a PROD Harmony URL', () => {
        expect(isHarmonyUrl('https://harmony.earthdata.nasa.gov/jobs/123')).to.be.true
    })

    it('returns true for a UAT Harmony URL', () => {
        expect(
            isHarmonyUrl('https://harmony.uat.earthdata.nasa.gov/data.tif?foo=bar')
        ).to.be.true
    })

    it('returns false for an unrelated host', () => {
        expect(isHarmonyUrl('https://example.com/data.tif')).to.be.false
    })

    it('returns false for the anonymous-access proxy', () => {
        expect(
            isHarmonyUrl(
                'https://sjldutoe6c.execute-api.us-east-1.amazonaws.com/default/harmony-proxy'
            )
        ).to.be.false
    })

    it('returns false for a relative path', () => {
        expect(isHarmonyUrl('/data.tif')).to.be.false
    })

    it('returns false for a malformed URL', () => {
        expect(isHarmonyUrl('not a url')).to.be.false
    })
})

describe('HarmonyAPI', () => {
    let apiGetStub: sinon.SinonStub

    beforeEach(() => {
        apiGetStub = sinon.stub(apiClient, 'get')
    })

    afterEach(() => {
        sinon.restore()
    })

    describe('getCollectionCapabilities', () => {
        it('should throw if conceptId is missing', async () => {
            try {
                await harmonyApi.getCollectionCapabilities()
                expect.fail('Expected getCollectionCapabilities to throw')
            } catch (err: any) {
                expect(err?.message).to.equal('`collectionConceptId` is required')
            }
        })

        it('should call capabilities endpoint with bearer token and version', async () => {
            apiGetStub.resolves(onlyNetcdf)

            const result = await harmonyApi.getCollectionCapabilities(
                onlyNetcdf.conceptId,
                { bearerToken: 'test-token' }
            )

            expect(apiGetStub.calledOnce).to.be.true
            expect(apiGetStub.firstCall.args[0]).to.equal(
                `https://harmony.earthdata.nasa.gov/capabilities?collectionId=${onlyNetcdf.conceptId}&version=3`
            )
            expect(apiGetStub.firstCall.args[1]).to.deep.equal({
                signal: undefined,
                headers: {
                    Authorization: 'Bearer test-token',
                },
            })
            expect(result.configuredOutputFormats).to.deep.equal([
                {
                    key: 'application/netcdf',
                    label: 'NetCDF',
                    description: 'Download data in NetCDF format',
                    serviceNames: ['podaac/l2-subsetter'],
                },
            ])
        })

        it('should call anonymous proxy when bearer token is not provided', async () => {
            apiGetStub.resolves(allServices)

            await harmonyApi.getCollectionCapabilities(allServices.conceptId)

            expect(apiGetStub.calledOnce).to.be.true
            expect(apiGetStub.firstCall.args[0]).to.equal(
                `https://sjldutoe6c.execute-api.us-east-1.amazonaws.com/default/harmony-proxy/capabilities?collectionId=${allServices.conceptId}&version=3`
            )
            expect(apiGetStub.firstCall.args[1]).to.deep.equal({
                signal: undefined,
                headers: {},
            })
        })

        it('should add conceptId to variables based on href when missing', async () => {
            const responseWithoutConceptIds = {
                ...onlyNetcdf,
                variables: onlyNetcdf.variables.map(variable => ({
                    ...variable,
                    conceptId: '',
                })),
            }

            apiGetStub.resolves(responseWithoutConceptIds)

            const result = await harmonyApi.getCollectionCapabilities(
                onlyNetcdf.conceptId,
                { bearerToken: 'token' }
            )

            expect(result.variables[0].conceptId).to.equal('V2778423892-GES_DISC')
            expect(result.variables[1].conceptId).to.equal('V2778427374-GES_DISC')
        })
    })

    describe('job endpoints', () => {
        // createJob fetches directly (rather than through apiClient) so it can inspect
        // the raw response for a job-creation redirect; stub `fetch` for these tests.
        function stubFetchJson(body: unknown) {
            return sinon.stub(globalThis, 'fetch').resolves(
                new Response(JSON.stringify(body), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' },
                })
            )
        }

        it('should create a job with absolute harmony request URL', async () => {
            const fetchStub = stubFetchJson({ id: 'job-1' })

            await harmonyApi.createJob(
                {
                    requestUrl:
                        'https://harmony.earthdata.nasa.gov/C123/ogc-api-coverages/1.0.0/rangeset?subset=lat(0:1)',
                } as any,
                { bearerToken: 'test-token' }
            )

            expect(fetchStub.calledOnce).to.be.true
            expect(fetchStub.firstCall.args[0]).to.equal(
                'https://harmony.earthdata.nasa.gov/C123/ogc-api-coverages/1.0.0/rangeset?subset=lat(0:1)'
            )
            expect(fetchStub.firstCall.args[1]).to.deep.equal({
                method: 'GET',
                headers: {
                    Authorization: 'Bearer test-token',
                },
                body: undefined,
                signal: undefined,
            })
        })

        it('should route createJob through the anonymous proxy when no bearer token is provided', async () => {
            const fetchStub = stubFetchJson({ id: 'job-anon' })

            await harmonyApi.createJob({
                hasShape: false,
                requestUrl:
                    'https://harmony.earthdata.nasa.gov/C123/ogc-api-coverages/1.0.0/rangeset?subset=lat(0:1)',
            } as any)

            expect(fetchStub.calledOnce).to.be.true
            expect(fetchStub.firstCall.args[0]).to.equal(
                'https://sjldutoe6c.execute-api.us-east-1.amazonaws.com/default/harmony-proxy/C123/ogc-api-coverages/1.0.0/rangeset?subset=lat(0:1)'
            )
            expect(fetchStub.firstCall.args[1]).to.deep.equal({
                method: 'GET',
                headers: {},
                body: undefined,
                signal: undefined,
            })
        })

        it('follows a job-creation redirect by fetching the job it points to', async () => {
            const fetchStub = sinon.stub(globalThis, 'fetch')
            fetchStub.onFirstCall().resolves(
                new Response(null, {
                    status: 303,
                    headers: {
                        Location: 'https://harmony.earthdata.nasa.gov/jobs/job-1',
                    },
                })
            )
            apiGetStub.resolves({
                jobID: 'job-1',
                status: 'running',
                links: [],
            })

            const result = await harmonyApi.createJob(
                {
                    hasShape: false,
                    requestUrl:
                        'https://harmony.earthdata.nasa.gov/C123/ogc-api-coverages/1.0.0/rangeset?subset=lat(0:1)',
                } as any,
                { bearerToken: 'test-token' }
            )

            expect(fetchStub.calledOnce).to.be.true
            // falls through to getJobStatus, which goes through apiClient.get
            expect(apiGetStub.calledOnce).to.be.true
            expect(apiGetStub.firstCall.args[0]).to.equal(
                'https://harmony.earthdata.nasa.gov/jobs/job-1'
            )
            expect(result).to.deep.equal({
                jobID: 'job-1',
                status: 'running',
                links: [],
            })
        })

        it('throws an HttpException for a redirect whose Location does not point at a job', async () => {
            sinon.stub(globalThis, 'fetch').resolves(
                new Response(null, {
                    status: 303,
                    headers: { Location: 'https://example.com/not-a-job' },
                })
            )

            try {
                await harmonyApi.createJob({
                    hasShape: false,
                    requestUrl:
                        'https://harmony.earthdata.nasa.gov/C123/ogc-api-coverages/1.0.0/rangeset?subset=lat(0:1)',
                } as any)
                expect.fail('Expected createJob to throw')
            } catch (err: any) {
                expect(err.status).to.equal(303)
            }
        })

        it('throws an HttpException with the server message for a non-redirect error response', async () => {
            sinon.stub(globalThis, 'fetch').resolves(
                new Response(
                    JSON.stringify({
                        description: 'No matching granules found.',
                    }),
                    {
                        status: 400,
                        headers: { 'Content-Type': 'application/json' },
                    }
                )
            )

            try {
                await harmonyApi.createJob({
                    hasShape: false,
                    requestUrl:
                        'https://harmony.earthdata.nasa.gov/C123/ogc-api-coverages/1.0.0/rangeset?subset=lat(0:1)',
                } as any)
                expect.fail('Expected createJob to throw')
            } catch (err: any) {
                expect(err.status).to.equal(400)
                expect(err.message).to.equal('No matching granules found.')
            }
        })

        it('should request job status from PROD URL when authenticated', async () => {
            apiGetStub.resolves({ status: 'running', links: [] })

            await harmonyApi.getJobStatus('abc123', {
                bearerToken: 'token',
            })

            expect(apiGetStub.calledOnce).to.be.true
            expect(apiGetStub.firstCall.args[0]).to.equal(
                'https://harmony.earthdata.nasa.gov/jobs/abc123'
            )
        })

        it('should request cancel endpoint via anonymous proxy when unauthenticated', async () => {
            apiGetStub.resolves({ status: 'canceled' })

            await harmonyApi.cancelJob('abc123')

            expect(apiGetStub.calledOnce).to.be.true
            expect(apiGetStub.firstCall.args[0]).to.equal(
                'https://sjldutoe6c.execute-api.us-east-1.amazonaws.com/default/harmony-proxy/jobs/abc123/cancel'
            )
        })

        it('should request resume endpoint from PROD URL when authenticated', async () => {
            apiGetStub.resolves({ status: 'running' })

            await harmonyApi.resumeJob('abc123', { bearerToken: 'test-token' })

            expect(apiGetStub.calledOnce).to.be.true
            expect(apiGetStub.firstCall.args[0]).to.equal(
                'https://harmony.earthdata.nasa.gov/jobs/abc123/resume'
            )
        })

        it('should request resume endpoint via anonymous proxy when unauthenticated', async () => {
            apiGetStub.resolves({ status: 'running' })

            await harmonyApi.resumeJob('abc123')

            expect(apiGetStub.calledOnce).to.be.true
            expect(apiGetStub.firstCall.args[0]).to.equal(
                'https://sjldutoe6c.execute-api.us-east-1.amazonaws.com/default/harmony-proxy/jobs/abc123/resume'
            )
        })

        describe('getJobs', () => {
            it('should request the jobs endpoint with no query params by default', async () => {
                apiGetStub.resolves({ count: 0, jobs: [], links: [] })

                await harmonyApi.getJobs(undefined, { bearerToken: 'token' })

                expect(apiGetStub.calledOnce).to.be.true
                expect(apiGetStub.firstCall.args[0]).to.equal(
                    'https://harmony.earthdata.nasa.gov/jobs?'
                )
            })

            it('should include page, limit, and label query params when provided', async () => {
                apiGetStub.resolves({ count: 0, jobs: [], links: [] })

                await harmonyApi.getJobs(
                    { page: 2, limit: 50, label: 'terra-time-average-map' },
                    { bearerToken: 'token' }
                )

                expect(apiGetStub.calledOnce).to.be.true
                expect(apiGetStub.firstCall.args[0]).to.equal(
                    'https://harmony.earthdata.nasa.gov/jobs?page=2&limit=50&label=terra-time-average-map'
                )
            })

            it('should route through the anonymous proxy when no bearer token is provided', async () => {
                apiGetStub.resolves({ count: 0, jobs: [], links: [] })

                await harmonyApi.getJobs({ limit: 10 })

                expect(apiGetStub.calledOnce).to.be.true
                expect(apiGetStub.firstCall.args[0]).to.equal(
                    'https://sjldutoe6c.execute-api.us-east-1.amazonaws.com/default/harmony-proxy/jobs?limit=10'
                )
            })
        })

        describe('job endpoint pagination', () => {
            it('should follow next links when job status is successful', async () => {
                // Page 1 response
                apiGetStub.onFirstCall().resolves({
                    jobID: 'job-123',
                    status: 'successful',
                    links: [
                        {
                            href: 'https://example.com/file1.nc',
                            rel: 'data',
                            title: 'file1.nc',
                        },
                        {
                            href: 'https://harmony.earthdata.nasa.gov/jobs/job-123?page=2',
                            rel: 'next',
                        },
                    ],
                })

                // Page 2 response (last page)
                apiGetStub.onSecondCall().resolves({
                    jobID: 'job-123',
                    status: 'successful',
                    links: [
                        {
                            href: 'https://example.com/file2.nc',
                            rel: 'data',
                            title: 'file2.nc',
                        },
                    ],
                })

                const status = await harmonyApi.getJobStatus('job-123', {
                    bearerToken: 'token',
                })

                expect(apiGetStub.calledTwice).to.be.true
                expect(status.links.filter(l => l.rel === 'data')).to.have.lengthOf(2)
                expect(status.links.find(l => l.rel === 'next')).to.be.undefined
            })

            it('should not follow next links while job is running', async () => {
                apiGetStub.resolves({
                    jobID: 'job-123',
                    status: 'running',
                    links: [
                        {
                            href: 'https://example.com/file1.nc',
                            rel: 'data',
                            title: 'file1.nc',
                        },
                        {
                            href: 'https://harmony.earthdata.nasa.gov/jobs/job-123?page=2',
                            rel: 'next',
                        },
                    ],
                })

                const status = await harmonyApi.getJobStatus('job-123', {
                    bearerToken: 'token',
                })

                expect(apiGetStub.calledOnce).to.be.true
                expect(status.links.filter(l => l.rel === 'data')).to.have.lengthOf(1)
            })

            it('should handle subsequent page failure gracefully and return available links', async () => {
                apiGetStub.onFirstCall().resolves({
                    jobID: 'job-123',
                    status: 'successful',
                    links: [
                        {
                            href: 'https://example.com/file1.nc',
                            rel: 'data',
                            title: 'file1.nc',
                        },
                        {
                            href: 'https://harmony.earthdata.nasa.gov/jobs/job-123?page=2',
                            rel: 'next',
                        },
                    ],
                })
                apiGetStub
                    .onSecondCall()
                    .rejects(new Error('Network error on page 2'))

                const status = await harmonyApi.getJobStatus('job-123', {
                    bearerToken: 'token',
                })

                expect(status.status).to.equal('successful')
                expect(status.links.filter(l => l.rel === 'data')).to.have.lengthOf(1)
            })
        })
    })

    describe('output format options', () => {
        it('should return NetCDF output formats if only NetCDF services available', () => {
            expect(
                harmonyApi.getOutputFormatOptions(onlyNetcdf as any)
            ).to.deep.equal([
                {
                    key: 'application/netcdf',
                    label: 'NetCDF',
                    description: 'Download data in NetCDF format',
                    serviceNames: ['podaac/l2-subsetter'],
                },
            ])
        })

        it('should include non-Giovanni formats when both Giovanni and non-Giovanni services are available', () => {
            expect(
                harmonyApi.getOutputFormatOptions(giovanniAndNetcdf as any)
            ).to.deep.equal([
                {
                    key: 'application/netcdf',
                    label: 'NetCDF',
                    description: 'Download data in NetCDF format',
                    serviceNames: ['sds/HOSS-geographic'],
                },
                {
                    key: 'text/csv',
                    label: 'CSV (point-based time series; one file)',
                    description: 'Single variable plotted over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-time-series-adapter'],
                },
                {
                    key: 'image/tiff',
                    label: 'GeoTIFF (time-averaged map; one file)',
                    description: 'Time averaged representation as map',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                },
                {
                    key: 'text/csv',
                    label: 'CSV (area-averaged time series; one file)',
                    description: 'Area averaged data over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                },
            ])
        })

        it('should include only Giovanni output formats when only Giovanni services are available', () => {
            expect(
                harmonyApi.getOutputFormatOptions(onlyGiovanniServices as any)
            ).to.deep.equal([
                {
                    key: 'text/csv',
                    label: 'CSV (point-based time series; one file)',
                    description: 'Single variable plotted over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-time-series-adapter'],
                },
                {
                    key: 'image/tiff',
                    label: 'GeoTIFF (time-averaged map; one file)',
                    description: 'Time averaged representation as map',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                },
                {
                    key: 'text/csv',
                    label: 'CSV (area-averaged time series; one file)',
                    description: 'Area averaged data over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                },
            ])
        })

        it('should include return point-based time series CSV when the giovanni-time-series adapter is the only Giovanni service', () => {
            const onlyTimeSeriesAdapter = {
                ...onlyGiovanniServices,
                services: onlyGiovanniServices.services.filter(
                    service => service.name === 'giovanni-time-series-adapter'
                ),
            }

            expect(
                harmonyApi.getOutputFormatOptions(onlyTimeSeriesAdapter as any)
            ).to.deep.equal([
                {
                    key: 'text/csv',
                    label: 'CSV (point-based time series; one file)',
                    description: 'Single variable plotted over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-time-series-adapter'],
                },
            ])
        })

        it('should include return area-averaged CSV and TIFF when the giovanni-averaging-service adapter is the only Giovanni service', () => {
            const onlyAveragingAdapter = {
                ...onlyGiovanniServices,
                services: onlyGiovanniServices.services.filter(
                    service => service.name === 'giovanni-averaging-service'
                ),
            }

            expect(
                harmonyApi.getOutputFormatOptions(onlyAveragingAdapter as any)
            ).to.deep.equal([
                {
                    key: 'image/tiff',
                    label: 'GeoTIFF (time-averaged map; one file)',
                    description: 'Time averaged representation as map',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                },
                {
                    key: 'text/csv',
                    label: 'CSV (area-averaged time series; one file)',
                    description: 'Area averaged data over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                },
            ])
        })

        it('should include csv from non-Giovanni service and deduplicate netcdf variants', () => {
            const nonGiovanniServices = {
                ...allServices,
                services: allServices.services.filter(
                    service => !service.name.toLowerCase().includes('giovanni')
                ),
            }

            expect(
                harmonyApi.getOutputFormatOptions(nonGiovanniServices as any)
            ).to.deep.equal([
                {
                    key: 'text/csv',
                    label: 'CSV',
                    description: 'Download data in CSV format',
                    serviceNames: ['foo-adapter'],
                },
                {
                    key: 'application/netcdf',
                    label: 'NetCDF',
                    description: 'Download data in NetCDF format',
                    serviceNames: ['sds/HOSS-geographic'],
                },
            ])
        })

        it('should include csv from non-Giovanni service and CSV from Giovanni and deduplicate netcdf variants', () => {
            expect(
                harmonyApi.getOutputFormatOptions(allServices as any)
            ).to.deep.equal([
                {
                    key: 'text/csv',
                    label: 'CSV',
                    description: 'Download data in CSV format',
                    serviceNames: ['foo-adapter'],
                },
                {
                    key: 'application/netcdf',
                    label: 'NetCDF',
                    description: 'Download data in NetCDF format',
                    serviceNames: ['sds/HOSS-geographic'],
                },
                {
                    key: 'text/csv',
                    label: 'CSV (point-based time series; one file)',
                    description: 'Single variable plotted over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-time-series-adapter'],
                },
                {
                    key: 'image/tiff',
                    label: 'GeoTIFF (time-averaged map; one file)',
                    description: 'Time averaged representation as map',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                },
                {
                    key: 'text/csv',
                    label: 'CSV (area-averaged time series; one file)',
                    description: 'Area averaged data over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                },
            ])
        })

        it('should normalize and deduplicate aliased MIME types to their canonical keys', () => {
            const aliasedCapabilities = {
                services: [
                    {
                        name: 'test-service',
                        capabilities: {
                            outputFormats: [
                                'application/x-netcdf4',
                                'application/netcdf4',
                                'application/x-netcdf',
                                'application/octet-stream',
                                'image/tif',
                                'image/jpg',
                            ],
                        },
                    },
                ],
            }

            expect(
                harmonyApi.getOutputFormatOptions(aliasedCapabilities as any)
            ).to.deep.equal([
                {
                    key: 'application/netcdf',
                    label: 'NetCDF',
                    description: 'Download data in NetCDF format',
                    serviceNames: ['test-service'],
                },
                {
                    key: 'application/x-hdf',
                    label: 'HDF-EOS5',
                    description: 'Download data in HDF-EOS5 format',
                    serviceNames: ['test-service'],
                },
                {
                    key: 'image/tiff',
                    label: 'TIFF',
                    description: 'Download data in TIFF format',
                    serviceNames: ['test-service'],
                },
                {
                    key: 'image/jpeg',
                    label: 'JPEG',
                    description: 'Download data in JPEG format',
                    serviceNames: ['test-service'],
                },
            ])
        })
    })

    describe('getSpatialCapabilitiesForFormat', () => {
        it('does not restrict capabilities when the format has no known backing service', () => {
            expect(
                getSpatialCapabilitiesForFormat(allServices as any, undefined)
            ).to.deep.equal({ bbox: true, shape: true })

            expect(
                getSpatialCapabilitiesForFormat(allServices as any, {
                    key: 'text/csv',
                    label: 'CSV',
                    description: '',
                })
            ).to.deep.equal({ bbox: true, shape: true })
        })

        it('reflects a point-only Giovanni time series service (no bbox, no shape)', () => {
            expect(
                getSpatialCapabilitiesForFormat(onlyGiovanniServices as any, {
                    key: 'text/csv',
                    label: 'CSV (point-based time series; one file)',
                    description: 'Single variable plotted over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-time-series-adapter'],
                })
            ).to.deep.equal({ bbox: false, shape: false })
        })

        it('reflects a Giovanni averaging service that supports bbox but not shape', () => {
            expect(
                getSpatialCapabilitiesForFormat(onlyGiovanniServices as any, {
                    key: 'text/csv',
                    label: 'CSV (area-averaged time series; one file)',
                    description: 'Area averaged data over time',
                    isGiovanniFormat: true,
                    serviceNames: ['giovanni-averaging-service'],
                })
            ).to.deep.equal({ bbox: true, shape: false })
        })

        it('reflects a non-Giovanni service that supports both bbox and shape', () => {
            expect(
                getSpatialCapabilitiesForFormat(giovanniAndNetcdf as any, {
                    key: 'application/netcdf',
                    label: 'NetCDF',
                    description: 'Download data in NetCDF format',
                    serviceNames: ['sds/HOSS-geographic'],
                })
            ).to.deep.equal({ bbox: true, shape: true })
        })

        it('is conservative when a format is backed by more than one service: requires all of them to support it', () => {
            const mixedCapabilities = {
                services: [
                    {
                        name: 'a',
                        capabilities: { subsetting: { bbox: true, shape: true } },
                    },
                    {
                        name: 'b',
                        capabilities: { subsetting: { bbox: false, shape: true } },
                    },
                ],
            }

            expect(
                getSpatialCapabilitiesForFormat(mixedCapabilities as any, {
                    key: 'application/netcdf',
                    label: 'NetCDF',
                    description: '',
                    serviceNames: ['a', 'b'],
                })
            ).to.deep.equal({ bbox: false, shape: true })
        })
    })
})
