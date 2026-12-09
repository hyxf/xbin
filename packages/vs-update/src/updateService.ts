import * as https from 'node:https'
import * as semver from 'semver'
import type {
    AvailableUpdate,
    UpdateCheckResult,
    UpdateHttpResponse,
    UpdateManifest,
    UpdateRequest,
} from './types.js'

export interface ReleaseLocations {
    downloadUrl: string
    releaseNotesUrl: string
    fileName: string
}

export interface ReleasePolicy {
    repository?: string
    assetName?: string
    releaseLocations?: (version: string) => ReleaseLocations
}

export interface NetworkOptions {
    requestTimeoutMs?: number
    maxDownloadBytes?: number
    maxManifestBytes?: number
    maxRedirects?: number
    userAgent?: string
}

export interface UpdateServiceOptions extends ReleasePolicy, NetworkOptions {
    metadataUrl: string
    displayName: string
    cacheBust?: boolean
    request?: UpdateRequest
}
const REQUEST_TIMEOUT_MS = 5_000
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024

export function shouldSkipAutomaticUpdate(
    update: AvailableUpdate,
    ignoredVersion: string | undefined,
): boolean {
    return !update.mandatory && ignoredVersion === update.manifest.latestVersion
}

export class UpdateService {
    constructor(private readonly options: UpdateServiceOptions) {
        validatePolicy(options)
        requireHttpsUrl(options.metadataUrl, 'Update metadata URL')
        validateNetworkOptions(options)
    }

    /** Validates trusted release metadata and determines whether an update is applicable. */
    async check(
        currentVersion: string,
        vscodeVersion: string,
    ): Promise<UpdateCheckResult> {
        const normalizedCurrentVersion = requireVersion(
            currentVersion,
            'The installed extension version',
        )
        const normalizedVscodeVersion = requireVersion(
            vscodeVersion,
            'The installed VS Code version',
        )
        const url = new URL(this.options.metadataUrl)
        if (this.options.cacheBust !== false)
            url.searchParams.set('t', String(Date.now()))
        const response = await (this.options.request
            ? this.options.request(url.toString())
            : requestUpdateManifest(url.toString(), this.options))
        if (response.status !== 200) {
            throw new Error(`Update service returned HTTP ${response.status}.`)
        }
        const manifest = parseUpdateManifest(response.body, this.options)
        if (!semver.gt(manifest.latestVersion, normalizedCurrentVersion)) {
            return {
                kind: 'upToDate',
                currentVersion: normalizedCurrentVersion,
            }
        }
        if (
            !semver.satisfies(
                normalizedVscodeVersion,
                manifest.compatibility.vscode,
                { includePrerelease: true },
            )
        ) {
            throw new Error(
                `${this.options.displayName} ${manifest.latestVersion} requires VS Code ${manifest.compatibility.vscode} (current: ${normalizedVscodeVersion}).`,
            )
        }
        return {
            kind: 'available',
            update: {
                manifest,
                currentVersion: normalizedCurrentVersion,
                mandatory:
                    manifest.minimumSupportedVersion !== undefined &&
                    semver.lt(
                        normalizedCurrentVersion,
                        manifest.minimumSupportedVersion,
                    ),
            },
        }
    }
}

export async function downloadUpdate(
    url: string,
    onProgress?: (
        downloadedBytes: number,
        totalBytes: number | undefined,
    ) => void,
    options: NetworkOptions = {},
): Promise<Buffer> {
    validateNetworkOptions(options)
    return requestUpdateFile(new URL(url), onProgress, 0, options)
}

export function parseUpdateManifest(
    body: string,
    options: ReleasePolicy,
): UpdateManifest {
    validatePolicy(options)
    let value: unknown
    try {
        value = JSON.parse(body)
    } catch (error) {
        throw new Error('Update service returned invalid JSON.', {
            cause: error,
        })
    }
    if (
        !isRecord(value) ||
        value.schemaVersion !== 1 ||
        value.channel !== 'stable'
    ) {
        throw new Error('Update service returned an unsupported manifest.')
    }
    const latestVersion = requireVersion(
        value.latestVersion,
        'Update manifest latestVersion',
    )
    const minimumSupportedVersion = optionalVersion(
        value.minimumSupportedVersion,
        'Update manifest minimumSupportedVersion',
    )
    if (
        typeof value.publishedAt !== 'string' ||
        Number.isNaN(Date.parse(value.publishedAt))
    ) {
        throw new Error('Update manifest publishedAt must be an ISO date.')
    }
    if (!isRecord(value.download) || !isRecord(value.compatibility)) {
        throw new Error(
            'Update manifest is missing download or compatibility information.',
        )
    }
    const expected =
        options.releaseLocations?.(latestVersion) ??
        githubLocations(options, latestVersion)
    const fileName = expected.fileName
    if (!/^[A-Za-z0-9_.-]+\.vsix$/i.test(fileName))
        throw new Error('Invalid release file name.')
    requireHttpsUrl(expected.downloadUrl, 'Release download URL')
    requireHttpsUrl(expected.releaseNotesUrl, 'Release notes URL')
    if (
        value.releaseNotes !== expected.releaseNotesUrl ||
        value.download.url !== expected.downloadUrl ||
        value.download.fileName !== fileName
    ) {
        throw new Error('Update manifest contains an untrusted release URL.')
    }
    if (
        typeof value.download.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/i.test(value.download.sha256)
    ) {
        throw new Error('Update manifest contains an invalid SHA-256 checksum.')
    }
    if (
        typeof value.compatibility.vscode !== 'string' ||
        !value.compatibility.vscode.trim() ||
        semver.validRange(value.compatibility.vscode.trim()) === null
    ) {
        throw new Error(
            'Update manifest contains an invalid VS Code compatibility range.',
        )
    }
    const manifest: UpdateManifest = {
        schemaVersion: 1,
        channel: 'stable',
        latestVersion,
        publishedAt: value.publishedAt,
        releaseNotes: value.releaseNotes,
        download: {
            url: value.download.url,
            fileName,
            sha256: value.download.sha256.toLowerCase(),
        },
        compatibility: { vscode: value.compatibility.vscode.trim() },
    }
    if (minimumSupportedVersion !== undefined) {
        manifest.minimumSupportedVersion = minimumSupportedVersion
    }
    return manifest
}

function requestUpdateManifest(
    url: string,
    options: NetworkOptions,
): Promise<UpdateHttpResponse> {
    return new Promise((resolve, reject) => {
        const request = https.get(
            url,
            {
                headers: {
                    Accept: 'application/json',
                    'User-Agent': options.userAgent ?? 'vs-update',
                },
            },
            (response) => {
                const chunks: Buffer[] = []
                let size = 0
                response.on('data', (chunk: Buffer) => {
                    size += chunk.length
                    if (size > (options.maxManifestBytes ?? 1024 * 1024)) {
                        response.destroy(
                            new Error('Update manifest is too large.'),
                        )
                        return
                    }
                    chunks.push(chunk)
                })
                response.on('end', () =>
                    resolve({
                        status: response.statusCode ?? 0,
                        body: Buffer.concat(chunks).toString('utf8'),
                    }),
                )
                response.once('aborted', () =>
                    reject(new Error('Update service response was aborted.')),
                )
                response.once('error', reject)
            },
        )
        request.on('error', reject)
        request.setTimeout(options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS, () =>
            request.destroy(new Error('Update check timed out.')),
        )
    })
}

function requestUpdateFile(
    url: URL,
    onProgress:
        | ((downloadedBytes: number, totalBytes: number | undefined) => void)
        | undefined,
    redirectCount: number,
    options: NetworkOptions,
): Promise<Buffer> {
    try {
        requireHttpsUrl(url.toString(), 'Update download URL')
    } catch (error) {
        return Promise.reject(error)
    }
    if (redirectCount > (options.maxRedirects ?? 5)) {
        return Promise.reject(
            new Error('Update download redirected too many times.'),
        )
    }
    return new Promise((resolve, reject) => {
        const request = https.get(
            url,
            {
                headers: {
                    Accept: 'application/octet-stream',
                    'User-Agent': options.userAgent ?? 'vs-update',
                },
            },
            (response) => {
                const status = response.statusCode ?? 0
                const location = response.headers.location
                if (status >= 300 && status < 400 && location !== undefined) {
                    response.resume()
                    let redirectUrl: URL
                    try {
                        redirectUrl = new URL(location, url)
                    } catch {
                        reject(
                            new Error(
                                'Update download returned an invalid redirect URL.',
                            ),
                        )
                        return
                    }
                    void requestUpdateFile(
                        redirectUrl,
                        onProgress,
                        redirectCount + 1,
                        options,
                    ).then(resolve, reject)
                    return
                }
                if (status !== 200) {
                    response.resume()
                    reject(
                        new Error(`Update download returned HTTP ${status}.`),
                    )
                    return
                }
                const totalBytes = response.headers['content-length']
                    ? Number(response.headers['content-length'])
                    : undefined
                if (
                    totalBytes !== undefined &&
                    (!Number.isSafeInteger(totalBytes) ||
                        totalBytes < 0 ||
                        totalBytes >
                            (options.maxDownloadBytes ?? MAX_DOWNLOAD_BYTES))
                ) {
                    response.resume()
                    reject(new Error('Update download is too large.'))
                    return
                }
                const chunks: Buffer[] = []
                let downloadedBytes = 0
                response.on('data', (chunk: Buffer) => {
                    downloadedBytes += chunk.length
                    if (
                        downloadedBytes >
                        (options.maxDownloadBytes ?? MAX_DOWNLOAD_BYTES)
                    ) {
                        response.destroy(
                            new Error('Update download is too large.'),
                        )
                        return
                    }
                    chunks.push(chunk)
                    onProgress?.(downloadedBytes, totalBytes)
                })
                response.on('end', () => resolve(Buffer.concat(chunks)))
                response.once('aborted', () =>
                    reject(new Error('Update download was aborted.')),
                )
                response.on('error', reject)
            },
        )
        request.on('error', reject)
        request.setTimeout(options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS, () =>
            request.destroy(new Error('Update download timed out.')),
        )
    })
}

function validatePolicy(options: ReleasePolicy): void {
    if (options.releaseLocations !== undefined) {
        if (
            typeof options.releaseLocations !== 'function' ||
            options.repository !== undefined ||
            options.assetName !== undefined
        ) {
            throw new Error(
                'Configure either releaseLocations or a GitHub repository and asset name.',
            )
        }
        return
    }
    if (
        !options.repository ||
        !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(options.repository) ||
        !options.assetName ||
        !/^[A-Za-z0-9_.-]+$/.test(options.assetName)
    ) {
        throw new Error('Invalid GitHub repository or asset name.')
    }
}

function githubLocations(
    options: ReleasePolicy,
    version: string,
): ReleaseLocations {
    const fileName = `${options.assetName}-${version}.vsix`
    return {
        fileName,
        downloadUrl: `https://github.com/${options.repository}/releases/download/v${version}/${fileName}`,
        releaseNotesUrl: `https://github.com/${options.repository}/releases/tag/v${version}`,
    }
}

function requireHttpsUrl(value: string, label: string): void {
    let url: URL
    try {
        url = new URL(value)
    } catch {
        throw new Error(`${label} must be a valid HTTPS URL.`)
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
        throw new Error(`${label} must use HTTPS without credentials.`)
    }
}

function validateNetworkOptions(options: NetworkOptions): void {
    for (const [name, value, minimum] of [
        ['requestTimeoutMs', options.requestTimeoutMs, 1],
        ['maxDownloadBytes', options.maxDownloadBytes, 1],
        ['maxManifestBytes', options.maxManifestBytes, 1],
        ['maxRedirects', options.maxRedirects, 0],
    ] as const) {
        if (
            value !== undefined &&
            (!Number.isSafeInteger(value) || value < minimum)
        ) {
            throw new Error(
                `${name} must be an integer greater than or equal to ${minimum}.`,
            )
        }
    }
    if (
        options.userAgent !== undefined &&
        (!options.userAgent || /[^\x20-\x7e]/.test(options.userAgent))
    ) {
        throw new Error('userAgent must be a non-empty HTTP header value.')
    }
}

function requireVersion(value: unknown, label: string): string {
    if (typeof value !== 'string' || !semver.valid(value)) {
        throw new Error(`${label} must be a valid semantic version.`)
    }
    return semver.clean(value) ?? value
}

function optionalVersion(value: unknown, label: string): string | undefined {
    if (value === undefined) {
        return undefined
    }
    return requireVersion(value, label)
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
