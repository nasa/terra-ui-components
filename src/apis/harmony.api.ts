import { authService } from '../auth/auth.service.js'
import { BadRequestException, HttpException } from '../exceptions/http.exception.js'
import { apiClient, type RequestOptions } from '../lib/api.client.js'
import type { HarmonyRequest } from '../lib/harmony/harmony.request.js'
import { invertObject } from '../utilities/object.js'

const API_VERSION = '3'

export const Environments = {
    PROD: 'PROD',
    UAT: 'UAT',
} as const

export type Environments = (typeof Environments)[keyof typeof Environments]

export const HARMONY_URLS = {
    [Environments.PROD]: 'https://harmony.earthdata.nasa.gov',
    [Environments.UAT]: 'https://harmony.uat.earthdata.nasa.gov',

    // for anonymous access, we have to go through our proxy since Harmony doesn't support anonymous requests directly
    // the proxy will add the necessary authentication to the request on the backend, so we can still use the same HarmonyRequest class to build the request URL with the appropriate parameters
    // the proxy also adds restrictions on how much data can be requested
    ANONYMOUS_ACCESS:
        'https://sjldutoe6c.execute-api.us-east-1.amazonaws.com/default/harmony-proxy',
}

export const CLOUD_GIOVANNI_URLS = {
    [Environments.PROD]: 'https://api.giovanni.earthdata.nasa.gov',
    [Environments.UAT]: 'https://api.giovanni.uat.earthdata.nasa.gov',
}

/**
 * Checks whether `url`'s origin is a real Harmony origin (PROD or UAT).
 */
export function isHarmonyUrl(url: string): boolean {
    try {
        const origin = new URL(url).origin
        return (
            origin === HARMONY_URLS[Environments.PROD] ||
            origin === HARMONY_URLS[Environments.UAT]
        )
    } catch {
        return false
    }
}

export enum Status {
    FETCHING = 'fetching',
    PREVIEWING = 'previewing',
    RUNNING = 'running',
    SUCCESSFUL = 'successful',
    FAILED = 'failed',
    CANCELED = 'canceled',
    PAUSED = 'paused',
    RUNNING_WITH_ERRORS = 'running_with_errors',
    COMPLETE_WITH_ERRORS = 'complete_with_errors',
}

export const FINAL_STATUSES = new Set<Status>([
    Status.SUCCESSFUL,
    Status.FAILED,
    Status.CANCELED,
    Status.COMPLETE_WITH_ERRORS,
])

// Jobs in these statuses are still working toward a result
export const IN_FLIGHT_STATUSES = new Set<Status>([
    Status.PREVIEWING,
    Status.RUNNING,
    Status.RUNNING_WITH_ERRORS,
    Status.PAUSED,
])

// Mirrors Harmony's canonical MIME-type-to-name mapping and alias table:
// https://github.com/nasa/harmony/blob/0f82b4f405373fe8c07eaa41a3840b0554356504/services/harmony/app/util/file-formats.ts
export const OUTPUT_FORMATS = {
    'application/netcdf': 'NETCDF-4',
    'application/x-hdf': 'HDF',
    'application/x-netcdf4;profile=opendap_url': 'NETCDF-4 (OPeNDAP URL)',
    'application/x-zarr': 'ZARR',
    'image/gif': 'GIF',
    'image/jpeg': 'JPEG',
    'image/png': 'PNG',
    'image/tiff': 'GEOTIFF',
    'text/csv': 'CSV',
    'application/shapefile+zip': 'Shapefile+zip',
} as const

export const MIME_TYPE_ALIASES: Record<string, keyof typeof OUTPUT_FORMATS> = {
    'application/netcdf4': 'application/netcdf',
    'application/x-netcdf': 'application/netcdf',
    'application/x-netcdf4': 'application/netcdf',
    'application/octet-stream': 'application/x-hdf',
    'image/tif': 'image/tiff',
    'image/jpg': 'image/jpeg',
}

export type OutputFormats = (typeof OUTPUT_FORMATS)[keyof typeof OUTPUT_FORMATS]

export const OUTPUT_MIME_TYPES = invertObject(OUTPUT_FORMATS)

export interface HarmonyCapabilitiesResponse {
    conceptId: string
    shortName: string
    summary: HarmonyCapabilitiesSummary
    services: Service[]
    variables: Variable[]
    capabilitiesVersion: string

    // this is a custom field that provides a better list of output formats to present the user including labels and descriptions
    configuredOutputFormats: ConfiguredOutputFormat[]
}

export interface HarmonyCapabilitiesSummary {
    subsetting: {
        bbox: boolean
        dimension: boolean
        shape: boolean
        temporal: boolean
        variable: boolean
    }
    reprojection: {
        supported: boolean
        supportedProjections: string[]
        interpolationMethods: string[]
    }
    averaging: {
        time: boolean
        area: boolean
    }
    concatenation: boolean
    outputFormats: string[]
}

export type ConfiguredOutputFormat = {
    key: string
    label: string
    description: string
    isGiovanniFormat?: boolean
    serviceNames?: string[]
}

export interface Service {
    name: string
    href: string
    capabilities: Capabilities
}

export interface Capabilities {
    subsetting: Subsetting
    outputFormats: string[]
    averaging?: Averaging
}

export interface Averaging {
    time: boolean
    area: boolean
}

export interface Subsetting {
    temporal: boolean
    variable: boolean
    multiple_variable?: boolean
    bbox?: boolean
    shape?: boolean
}

export interface Variable {
    conceptId: string
    name: string
    href: string
}

export type SubsetJobStatus = {
    jobID: string
    status: Status
    message: string
    progress: number
    createdAt: string
    updatedAt: string
    dataExpiration: string
    request: string
    numInputGranules: number
    originalDataSize?: string
    outputDataSize?: string
    dataSizePercentChange?: string
    labels?: string[]
    errors?: Array<SubsetJobError>
    links: Array<SubsetJobLink>
    /** Thumbnail image blob stored locally in IndexedDB, if available */
    thumbnailBlob?: Blob
}

export type SubsetJobError = {
    url: string
    message: string
}

export type SubsetJobLink = {
    title: string
    href: string
    rel: string
    type: string
    bbox?: number[]
    temporal?: {
        start: string
        end: string
    }
}

export type SearchOptions = {
    signal?: AbortSignal
    bearerToken?: string | null
    environment?: 'uat' | 'prod'
}

export type SubsetJobs = {
    count: number
    jobs: Array<SubsetJobStatus>
}

/**
 * Harmony REST API wrapper for OGC-based subset job operations.
 * Makes direct HTTP calls to the Harmony service endpoints.
 */
class HarmonyApi {
    /**
     * Returns collection capabilities including available services, output formats, subsetting options, etc.
     * from the Harmony /capabilities endpoint
     */
    async getCollectionCapabilities(conceptId?: string, options?: RequestOptions) {
        if (!conceptId) {
            throw new BadRequestException({
                message: '`collectionConceptId` is required',
            })
        }

        const capabilities = await this.#request<HarmonyCapabilitiesResponse>(
            `capabilities?collectionId=${conceptId}&version=${API_VERSION}`,
            options
        )

        // the variables returned from the Harmony capabilities endpoint don't include the concept ID
        // but we can extract it from the href property and add it to each variable for easier reference later
        capabilities.variables = this.addConceptIdToVariables(capabilities.variables)

        // add a custom property to the capabilities response that provides a better list of output formats to present to the user
        // including labels and descriptions
        capabilities.configuredOutputFormats =
            this.getOutputFormatOptions(capabilities)

        //! Requested 9/02/2026 to always show temporal selections in the subsetter.
        //! For services with no temporal subsetting, Harmony will fetch ALL granules.
        //! By setting temporal and bbox to true, Harmony will query CMR for a subset of granules instead, much more performant
        capabilities.summary.subsetting.temporal = true
        capabilities.summary.subsetting.bbox = true

        return capabilities
    }

    /**
     * Gets a user's Harmony jobs
     */
    async getJobs(
        params?: {
            page?: number
            limit?: number
            // Filters jobs to those which include at least one of the labels specified. Multiple labels can be specified using a comma-separated list.
            label?: string
        },
        options?: SearchOptions
    ) {
        const queryParams = new URLSearchParams()
        if (params?.page) queryParams.append('page', params.page.toString())
        if (params?.limit) queryParams.append('limit', params.limit.toString())
        if (params?.label) queryParams.append('label', params.label)

        return this.#request<{
            count: number
            jobs: SubsetJobStatus[]
            links: SubsetJobLink[]
        }>(`jobs?${queryParams.toString()}`, options)
    }

    /**
     * Create a subset job by sending a GET request to the Harmony OGC API endpoint.
     * When the request includes a shape, sends a multipart POST with all params in the
     * form body alongside the shapefile (per HARMONY-290, query params + file upload
     * cannot be combined).
     */
    async createJob(
        harmonyRequest: HarmonyRequest,
        options?: SearchOptions
    ): Promise<SubsetJobStatus> {
        if (harmonyRequest.hasShape) {
            return this.#createJobRequest(
                harmonyRequest.baseUrl,
                options,
                harmonyRequest.buildFormData()
            )
        }
        return this.#createJobRequest(harmonyRequest.requestUrl, options)
    }

    /**
     * Sends the actual job-creation request to Harmony. Normally Harmony responds with
     * the new job's JSON body directly, but it will sometimes instead respond with a
     * 3xx redirect pointing at the job it just created (observed once preview was
     * re-enabled via `skipPreview` removal — see UXD-220). Since that behavior is
     * specific to job creation, we fetch directly here (rather than going through
     * `#request`/`apiClient`) so we can inspect the raw response for a redirect before
     * deciding how to handle it: if it points at a job, fetch that job's status and
     * return it as if it had been returned directly; otherwise fall back to the same
     * response handling `apiClient` would normally provide.
     */
    async #createJobRequest(
        url: string,
        options?: SearchOptions,
        body?: FormData
    ): Promise<SubsetJobStatus> {
        const { url: resolvedUrl, headers } = this.#resolveRequest(url, options)

        const res = await fetch(resolvedUrl, {
            method: body ? 'POST' : 'GET',
            headers,
            body,
            signal: options?.signal,
        })

        if (res.status >= 300 && res.status < 400) {
            const location = res.headers.get('Location')
            const jobId = location?.match(/\/jobs\/([^/?#]+)\/?$/)?.[1]

            if (jobId) {
                return this.getJobStatus(jobId, options)
            }
        }

        if (!res.ok) {
            if (res.status === 401) {
                authService.logout() // clear any existing auth state since our token is no longer valid
            }

            if (!res.headers.get('Content-Type')?.includes('json')) {
                const text = await res.text()
                throw new HttpException({
                    status: res.status,
                    message: text || `HTTP ${res.status}`,
                })
            }

            const json = await res.json()
            throw new HttpException({
                status: res.status,
                message:
                    json.message ??
                    json.description ??
                    json.errors?.[0] ??
                    `HTTP ${res.status}`,
            })
        }

        return res.json() as Promise<SubsetJobStatus>
    }

    /**
     * Fetches a specific page of job results from a full URL (such as a `rel: "next"` link).
     */
    async getJobPage(url: string, options?: SearchOptions): Promise<SubsetJobStatus> {
        const status = await this.#request<SubsetJobStatus>(url, options)
        status.links = (status.links || []).map(link =>
            HarmonyApi.normalizeJobLink(link)
        )
        return status
    }

    /**
     * Get the current status of an existing subset job.
     * Intended for polling until the job reaches a final state.
     * Final state triggers a check for a "next" link to support paginated responses.
     */
    async getJobStatus(
        jobId: string,
        options?: SearchOptions
    ): Promise<SubsetJobStatus> {
        const status = await this.#request<SubsetJobStatus>(`jobs/${jobId}`, options)
        status.links = (status.links || []).map(link =>
            HarmonyApi.normalizeJobLink(link)
        )

        // Only fetch subsequent link pages once the job has completed processing.
        // NOTE: Eagerly paginating terminal jobs ensures export actions (e.g. text file,
        // python script) have all links in memory. For extremely large requests (>100k links),
        // this can require many sequential roundtrips (at 2,000 links/page). If this causes
        // performance bottlenecks in practice, consider deferring pagination to on-demand export/download.
        if (
            status.status === Status.SUCCESSFUL ||
            status.status === Status.COMPLETE_WITH_ERRORS
        ) {
            try {
                const visited = new Set<string>()
                let nextLink = status.links.find(link => link.rel === 'next')

                while (nextLink?.href && !visited.has(nextLink.href)) {
                    visited.add(nextLink.href)

                    const pageData = await this.getJobPage(nextLink.href, options)

                    // Only append data links from subsequent pages to avoid duplicate metadata stubs
                    const dataLinks = (pageData.links || []).filter(
                        link => link.rel === 'data'
                    )
                    status.links.push(...dataLinks)

                    // Find next link from the newly fetched page
                    nextLink = (pageData.links || []).find(
                        link => link.rel === 'next'
                    )
                }
            } catch (error) {
                if (options?.signal?.aborted) {
                    throw error
                }

                console.warn(
                    `Failed to fetch all paginated links for job ${jobId}; returning available links:`,
                    error
                )
            } finally {
                // Always remove remaning 'next' links so terminal-state jobs don't cache pagination links, which could be state.
                status.links = status.links.filter(link => link.rel !== 'next')
            }
        }

        return status
    }

    /**
     * Normalizes a job link so that data links with a missing or generic title
     * ("OPeNDAP Request URL") get a more informative title derived from the href.
     * Everything after `/granules/` in the URL is used; if that segment is not
     * present the full href is used as a fallback.
     */
    static normalizeJobLink(link: SubsetJobLink): SubsetJobLink {
        const isFallbackTitle =
            !link.title ||
            link.title === 'OPeNDAP Request URL' ||
            link.title === 'OPeNAP Request URL'
        if (!isFallbackTitle || link.rel !== 'data') return link

        const granulesIdx = link.href.indexOf('/granules/')
        const title =
            granulesIdx !== -1
                ? link.href.slice(granulesIdx + '/granules/'.length)
                : link.href
        return { ...link, title }
    }

    /**
     * Removes one or more labels from one or more Harmony jobs.
     * After removal, the jobs will no longer match label-based filters.
     *
     * @example
     * await harmonyApi.removeJobLabels({ jobIDs: ['abc', 'def'], labels: ['my-label'] }, { bearerToken })
     */
    async removeJobLabels(
        params: { jobIDs: string[]; labels: string[] },
        options?: SearchOptions
    ): Promise<void> {
        const url = `${HARMONY_URLS[Environments.PROD]}/labels`
        return apiClient.delete<void>(url, {
            body: { jobID: params.jobIDs, label: params.labels },
            headers: {
                'Content-Type': 'application/json',
                ...(options?.bearerToken && {
                    Authorization: `Bearer ${options.bearerToken}`,
                }),
            },
            signal: options?.signal,
        })
    }

    /**
     * Given a jobId for a running job, send a cancellation request to the Harmony API.
     * Returns the updated job status after cancellation.
     */
    async cancelJob(
        jobId: string,
        options?: SearchOptions
    ): Promise<SubsetJobStatus> {
        return this.#request<SubsetJobStatus>(`jobs/${jobId}/cancel`, options)
    }

    /**
     * Given a jobId for a job that's paused for preview, send a resume request to the
     * Harmony API so it continues processing the remainder of the job.
     * Returns the updated job status after resuming.
     */
    async resumeJob(
        jobId: string,
        options?: SearchOptions
    ): Promise<SubsetJobStatus> {
        return this.#request<SubsetJobStatus>(`jobs/${jobId}/resume`, options)
    }

    /**
     * When a Harmony job finishes, it provides URLs for downloading the results. This method can be used to fetch the results from those URLs, which may require authentication if the data is not public.
     */
    async fetchUrl(url: string, options?: SearchOptions) {
        // we want to remove known Cloud Giovanni hostnames from the beginning of the URL if present so that the request goes through our anonymous proxy
        const relativeUrl = url
            .replace(CLOUD_GIOVANNI_URLS.PROD, '')
            .replace(CLOUD_GIOVANNI_URLS.UAT, '')

        return this.#request(relativeUrl, options)
    }

    /**
     * Resolves the final request URL (substituting in the anonymous proxy when no
     * bearer token is present) and the auth headers for a Harmony request. Shared by
     * `#request` and `#createJobRequest` so both route through the proxy consistently.
     */
    #resolveRequest(url: string, options?: SearchOptions) {
        let environmentUrl = HARMONY_URLS[Environments.PROD] // TODO: support for UAT

        if (!options?.bearerToken) {
            // if we don't have a bearer token, we'll use the anonymous access URL which goes through our proxy
            environmentUrl = HARMONY_URLS.ANONYMOUS_ACCESS
        }

        if (!url.startsWith('http')) {
            // if url is a relative path, prepend the base Harmony URL
            url = `${environmentUrl}/${url}`
        } else if (!options?.bearerToken) {
            // if url is an absolute Harmony URL but the user is anonymous (no bearer token),
            // replace the Harmony base URL with the anonymous proxy so the request is routed correctly
            url = url
                .replace(
                    HARMONY_URLS[Environments.PROD],
                    HARMONY_URLS.ANONYMOUS_ACCESS
                )
                .replace(
                    HARMONY_URLS[Environments.UAT],
                    HARMONY_URLS.ANONYMOUS_ACCESS
                )
        }

        const headers: HeadersInit = {
            ...(options?.bearerToken && {
                Authorization: `Bearer ${options.bearerToken}`,
            }),
        }

        return { url, headers }
    }

    #request<T>(url: string, options?: SearchOptions, body?: FormData) {
        const { url: resolvedUrl, headers } = this.#resolveRequest(url, options)

        if (body) {
            return apiClient.post<T>(resolvedUrl, body, {
                signal: options?.signal,
                headers,
            })
        }

        return apiClient.get<T>(resolvedUrl, {
            signal: options?.signal,
            headers,
        })
    }

    /**
     * Extracts the variable concept ID from the variable's href and adds it as a property on the variable object.
     */
    addConceptIdToVariables(variables: Variable[]) {
        return variables.map(v => {
            const match = v.href.match(/\/concepts\/(V\d+-\w+)$/)
            if (match) {
                v.conceptId = match[1]
            }
            return v
        })
    }

    /**
     * Processes the Harmony capabilities response to generate a list of output format options with user-friendly labels and descriptions.
     * If Giovanni is the only service available, only return Giovanni-specific formats.
     * If Giovanni is present with other services, include both Giovanni and non-Giovanni formats, avoiding duplicates.
     * If Giovanni is not present, return only non-Giovanni formats.
     */
    getOutputFormatOptions(capabilities: HarmonyCapabilitiesResponse) {
        const hasNonGiovanniServices = this.#hasNonGiovanniServices(capabilities)
        const hasGiovanniServices = this.#hasGiovanniServices(capabilities)
        const giovanniFormats = hasGiovanniServices
            ? this.#getGiovanniFormats(capabilities)
            : []

        // If Giovanni is the only service, use only Giovanni formats
        if (hasGiovanniServices && !hasNonGiovanniServices) {
            return giovanniFormats
        }

        const outputFormats: ConfiguredOutputFormat[] = []

        // Get formats only from non-Giovanni services
        const nonGiovanniFormats = this.#getNonGiovanniFormats(capabilities)

        // Process non-Giovanni output formats
        nonGiovanniFormats.forEach(({ format, serviceNames }) => {
            let label = format
            let description = `Download data in ${format} format`

            // MIME types are de-duplicated before this point, so this list is canonical
            switch (format) {
                case 'application/x-hdf':
                    label = 'HDF-EOS5'
                    description = 'Download data in HDF-EOS5 format'
                    break

                case 'application/netcdf':
                    label = 'NetCDF'
                    description = 'Download data in NetCDF format'
                    break

                case 'application/shapefile+zip':
                    label = 'Shapefile+zip'
                    description = 'Download data in Shapefile+zip format'
                    break

                case 'application/x-netcdf4;profile=opendap_url':
                    label = 'OPeNDAP URL (x-netcdf4)'
                    description = 'Download data in OPeNDAP URL (x-netcdf4) format'
                    break

                case 'application/x-zarr':
                    label = 'ZARR'
                    description = 'Download data in ZARR format'
                    break

                case 'text/csv':
                    label = 'CSV'
                    description = 'Download data in CSV format'
                    break

                case 'image/tiff':
                    label = 'TIFF'
                    description = 'Download data in TIFF format'
                    break

                case 'image/png':
                    label = 'PNG'
                    description = 'Download data in PNG format'
                    break

                case 'image/jpeg':
                    label = 'JPEG'
                    description = 'Download data in JPEG format'
                    break

                default:
                    // for unknown formats, we can just use the MIME type as the label and a generic description
                    label = format
                    description = `Download data in ${format} format`
            }

            outputFormats.push({
                key: format,
                label,
                description,
                serviceNames,
            })
        })

        // Add Giovanni-specific formats if Giovanni is present with other services
        if (hasGiovanniServices && hasNonGiovanniServices) {
            outputFormats.push(...giovanniFormats)
        }

        return outputFormats
    }

    #hasGiovanniServices(capabilities: HarmonyCapabilitiesResponse): boolean {
        return (
            capabilities?.services?.some(service =>
                service.name.toLowerCase().includes('giovanni')
            ) ?? false
        )
    }

    #hasNonGiovanniServices(capabilities: HarmonyCapabilitiesResponse): boolean {
        return (
            capabilities?.services?.some(
                service => !service.name.toLowerCase().includes('giovanni')
            ) ?? false
        )
    }

    #getNonGiovanniFormats(
        capabilities: HarmonyCapabilitiesResponse
    ): Array<{ format: string; serviceNames: string[] }> {
        if (!capabilities?.services) {
            return []
        }

        const nonGiovanniServices = capabilities.services.filter(
            service => !service.name.toLowerCase().includes('giovanni')
        )

        // Collect all unique output formats from non-Giovanni services,
        // normalizing aliased MIME types to their canonical key
        const formatToServiceNames = new Map<string, Set<string>>()

        nonGiovanniServices.forEach(service => {
            service.capabilities.outputFormats?.forEach((format: any) => {
                const rawMimeType =
                    typeof format !== 'string' && 'mimeType' in format
                        ? format.mimeType
                        : format

                const canonicalFormat = MIME_TYPE_ALIASES[rawMimeType] ?? rawMimeType

                if (!formatToServiceNames.has(canonicalFormat)) {
                    formatToServiceNames.set(canonicalFormat, new Set())
                }
                formatToServiceNames.get(canonicalFormat)!.add(service.name)
            })
        })

        return Array.from(formatToServiceNames.entries()).map(
            ([format, serviceNames]) => ({
                format,
                serviceNames: Array.from(serviceNames),
            })
        )
    }

    #getGiovanniFormats(
        capabilities: HarmonyCapabilitiesResponse
    ): ConfiguredOutputFormat[] {
        const giovanniFormats: ConfiguredOutputFormat[] = []

        capabilities.services.forEach(service => {
            const serviceName = service.name.toLowerCase()

            if (serviceName.includes('giovanni-time-series')) {
                giovanniFormats.push({
                    key: 'text/csv',
                    label: 'CSV (point-based time series; one file)',
                    description: 'Single variable plotted over time',
                    isGiovanniFormat: true,
                    serviceNames: [service.name],
                })
            }

            if (serviceName.includes('giovanni-averaging')) {
                giovanniFormats.push(
                    {
                        key: 'image/tiff',
                        label: 'GeoTIFF (time-averaged map; one file)',
                        description: 'Time averaged representation as map',
                        isGiovanniFormat: true,
                        serviceNames: [service.name],
                    },
                    {
                        key: 'text/csv',
                        label: 'CSV (area-averaged time series; one file)',
                        description: 'Area averaged data over time',
                        isGiovanniFormat: true,
                        serviceNames: [service.name],
                    }
                )
            }
        })

        return giovanniFormats.filter(
            (format, index, formats) =>
                formats.findIndex(existing => existing.label === format.label) ===
                index
        )
    }
}

export const harmonyApi = new HarmonyApi()

export function getSpatialCapabilitiesForFormat(
    capabilities: HarmonyCapabilitiesResponse | undefined,
    format: ConfiguredOutputFormat | undefined
): { bbox: boolean; shape: boolean } {
    const serviceNames = format?.serviceNames
    const services = serviceNames?.length
        ? capabilities?.services?.filter(service =>
              serviceNames.includes(service.name)
          )
        : undefined

    if (!services || services.length === 0) {
        return { bbox: true, shape: true }
    }

    return {
        bbox: services.every(
            service => service.capabilities?.subsetting?.bbox === true
        ),
        shape: services.every(
            service => service.capabilities?.subsetting?.shape === true
        ),
    }
}
