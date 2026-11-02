import {
    constants as fsConstants,
    realpathSync,
    statSync,
    type Stats,
} from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import { isIPv6 } from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import open from 'open'

/* =========================
 * Type Definitions
 * ========================= */

interface MimeTypeMap {
    readonly [key: string]: string
}

/** Configuration for starting a static file server without parsing CLI arguments. */
export interface ServerConfig {
    readonly name: string
    /** Directory to serve. Defaults to this package's `dist` directory. */
    readonly distDir?: string
    /** Listening port; use `0` to let the operating system choose one. */
    readonly port?: number
    /** Interface or address to bind to. Defaults to `127.0.0.1`. */
    readonly host?: string
    /** Open the server URL in a browser after it starts. Defaults to `true`. */
    readonly openBrowser?: boolean
    /** File served for requests to `/`. Defaults to `index.html`. */
    readonly indexFile?: string
    /** Public cache lifetime in seconds. Must be a non-negative safe integer. */
    readonly cacheMaxAge?: number
}

interface InternalServerConfig {
    readonly name: string
    readonly distDir: string
    readonly indexFile: string
    readonly cacheMaxAge: number
    readonly port: number
    readonly host: string
    readonly openBrowser: boolean
}

class RequestError extends Error {
    /** Create an HTTP error with the response status to send to the client. */
    constructor(
        readonly statusCode: number,
        message: string,
    ) {
        super(message)
    }
}

/* =========================
 * Constants
 * ========================= */

const MIME_TYPES: MimeTypeMap = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
}

/* =========================
 * Utilities
 * ========================= */

/** Return whether a listening port is in the valid TCP range, including 0 for ephemeral binding. */
function validatePort(port: number): boolean {
    return Number.isInteger(port) && port >= 0 && port <= 65535
}

/** Resolve and validate the serving root and its required index file. */
function validateDistDir(distDir: string, indexFile: string): string {
    const realDistDir = realpathSync(path.resolve(distDir))
    if (!statSync(realDistDir).isDirectory()) {
        throw new Error(`dist path is not a directory: ${distDir}`)
    }

    const indexPath = path.resolve(realDistDir, indexFile)
    if (!isPathSafe(indexPath, realDistDir)) {
        throw new Error('index file must be inside the dist directory')
    }

    const realIndexPath = realpathSync(indexPath)
    if (
        !isPathSafe(realIndexPath, realDistDir) ||
        !statSync(realIndexPath).isFile()
    ) {
        throw new Error(`${indexFile} must be a file inside the dist directory`)
    }

    return realDistDir
}

/** Look up the response MIME type from a file extension. */
function getMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase()
    return MIME_TYPES[ext] || 'application/octet-stream'
}

/** Build a browser-usable URL from a listening host and port. */
function getServerUrl(host: string, port: number): string {
    // Wildcard addresses are for binding; use a loopback address in browser URLs.
    let urlHost = host
    if (host === '0.0.0.0') urlHost = '127.0.0.1'

    const ipv6Address = urlHost.split('%', 1)[0]
    if (
        ipv6Address &&
        isIPv6(ipv6Address) &&
        ipv6Address.split(':').every((part) => part === '' || /^0+$/.test(part))
    ) {
        urlHost = '::1'
    }

    if (urlHost.includes(':')) {
        urlHost = `[${urlHost.replace('%', '%25')}]`
    }

    return `http://${urlHost}:${port}`
}

/** Check that a resolved path is the base directory or one of its descendants. */
function isPathSafe(filePath: string, baseDir: string): boolean {
    const relativePath = path.relative(baseDir, filePath)
    return (
        relativePath === '' ||
        (!path.isAbsolute(relativePath) &&
            relativePath !== '..' &&
            !relativePath.startsWith(`..${path.sep}`))
    )
}

/** Send a short UTF-8 text response with optional additional headers. */
function sendTextResponse(
    res: http.ServerResponse,
    statusCode: number,
    message: string,
    headers: http.OutgoingHttpHeaders = {},
): void {
    res.writeHead(statusCode, {
        'Content-Type': 'text/plain; charset=utf-8',
        ...headers,
    })
    res.end(message)
}

/** Decode a request URL and reject malformed or lexically escaping paths. */
async function resolveRequestFilePath(
    requestUrl: string | undefined,
    distDir: string,
    indexFile: string,
): Promise<string> {
    let urlPath: string
    try {
        urlPath = decodeURIComponent(
            new URL(requestUrl ?? '/', 'http://localhost').pathname,
        )
    } catch {
        throw new RequestError(400, 'Bad Request')
    }

    const relativePath =
        urlPath === '/' ? indexFile : urlPath.replace(/^\//, '')
    if (relativePath.includes('\0')) {
        throw new RequestError(400, 'Bad Request')
    }

    // This lexical check is followed by realpath and file-handle checks before serving.
    const filePath = path.resolve(distDir, relativePath)
    if (!isPathSafe(filePath, distDir)) {
        throw new RequestError(403, 'Forbidden')
    }
    return filePath
}

/** Compare filesystem identity for a path and an already-open file handle. */
function isSameFile(left: Stats, right: Stats): boolean {
    // Ensure the path still names the file opened earlier, even if it changed meanwhile.
    return left.dev === right.dev && left.ino === right.ino
}

/* =========================
 * Request Handler
 * ========================= */

/** Serve one GET or HEAD request after validating its target and file handle. */
async function handleRequest(
    req: http.IncomingMessage,
    res: http.ServerResponse,
    distDir: string,
    indexFile: string,
    cacheMaxAge: number,
): Promise<void> {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendTextResponse(res, 405, 'Method Not Allowed', {
            Allow: 'GET, HEAD',
        })
        return
    }

    let fileHandle: Awaited<ReturnType<typeof fs.open>> | undefined
    try {
        const filePath = await resolveRequestFilePath(
            req.url,
            distDir,
            indexFile,
        )

        const realFilePath = await fs.realpath(filePath)
        if (!isPathSafe(realFilePath, distDir)) {
            throw new RequestError(403, 'Forbidden')
        }

        const pathStats = await fs.stat(realFilePath)
        if (!pathStats.isFile()) {
            throw new RequestError(403, 'Forbidden')
        }

        const openFlags =
            process.platform === 'win32'
                ? fsConstants.O_RDONLY
                : fsConstants.O_RDONLY | fsConstants.O_NONBLOCK
        // On POSIX, O_NONBLOCK prevents a raced replacement with a FIFO from stalling open().
        fileHandle = await fs.open(realFilePath, openFlags)
        const stats = await fileHandle.stat()
        const verifiedPath = await fs.realpath(filePath)
        if (!isPathSafe(verifiedPath, distDir)) {
            throw new RequestError(403, 'Forbidden')
        }
        const verifiedStats = await fs.stat(verifiedPath)
        if (!stats.isFile() || !isSameFile(stats, verifiedStats)) {
            throw new RequestError(403, 'Forbidden')
        }

        if (res.destroyed) return

        const contentType = getMimeType(verifiedPath)
        res.writeHead(200, {
            'Content-Type': contentType,
            'Cache-Control': `public, max-age=${cacheMaxAge}`,
        })

        if (req.method === 'HEAD') {
            await fileHandle.close()
            fileHandle = undefined
            res.end()
            return
        }

        const stream = fileHandle.createReadStream({ autoClose: true })
        fileHandle = undefined
        // Destroy the file stream if the client disconnects before the response ends.
        const destroyStreamOnResponseClose = (): void => {
            stream.destroy()
        }
        res.once('close', destroyStreamOnResponseClose)
        // Remove the response listener once the file stream has finished or been destroyed.
        stream.once('close', (): void => {
            res.off('close', destroyStreamOnResponseClose)
        })
        // A read failure after headers are sent requires closing the response socket.
        stream.on('error', (err: Error): void => {
            console.error('File stream error:', err)
            res.destroy()
        })
        stream.pipe(res)
    } catch (err) {
        if (res.destroyed) return
        if (err instanceof RequestError) {
            sendTextResponse(res, err.statusCode, err.message)
            return
        }
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            sendTextResponse(res, 404, 'Not Found')
            return
        }
        console.error('Request error:', err)
        if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'text/plain' })
            res.end('Internal Server Error')
        } else {
            res.destroy()
        }
    } finally {
        if (fileHandle) {
            await fileHandle.close().catch((): void => undefined)
        }
    }
}

/* =========================
 * Server Core
 * ========================= */

/** Create, configure, and listen with the validated internal server settings. */
function createStaticServer(config: InternalServerConfig): http.Server {
    const { name, port, host, distDir, openBrowser, indexFile, cacheMaxAge } =
        config

    let realDistDir: string
    try {
        realDistDir = validateDistDir(distDir, indexFile)
    } catch (err) {
        throw new Error(
            `Invalid distribution directory: ${(err as Error).message}`,
            {
                cause: err,
            },
        )
    }

    const server = http.createServer((req, res): void => {
        // Handle requests asynchronously without blocking Node's HTTP callback.
        void handleRequest(req, res, realDistDir, indexFile, cacheMaxAge)
    })

    // Report bind and server errors without terminating the embedding process.
    server.on('error', (err: NodeJS.ErrnoException): void => {
        if (err.code === 'EADDRINUSE') {
            console.error(`❌ Port ${port} is already in use`)
        } else if (err.code === 'EACCES') {
            console.error(`❌ Permission denied for port ${port}`)
        } else {
            console.error(`❌ Server error: ${err.message}`)
        }
    })

    server.listen(port, host, (): void => {
        // Read the actual port here because port 0 is assigned by the operating system.
        const address = server.address()
        if (!address || typeof address === 'string') {
            console.error('❌ Could not determine the server address')
            server.close()
            return
        }
        const actualPort = address.port
        const url = getServerUrl(host, actualPort)
        console.log(`🚀 ${name} running at ${url}`)
        console.log(`📁 Serving: ${realDistDir}`)
        console.log('Press Ctrl+C to stop\n')

        if (openBrowser) {
            // Browser launch failure should not stop an otherwise healthy server.
            void open(url).catch((err: Error): void => {
                console.warn(`⚠️  Could not open browser: ${err.message}`)
            })
        }
    })

    return server
}

/* =========================
 * Main Entry
 * ========================= */

/**
 * Start serving files and return the underlying HTTP server.
 * This API does not inspect `process.argv` or install process signal handlers.
 */
export function startServer(config: ServerConfig): http.Server {
    const {
        name,
        distDir = path.resolve(
            path.dirname(fileURLToPath(import.meta.url)),
            '../dist',
        ),
        port = 3000,
        host = '127.0.0.1',
        openBrowser = true,
        indexFile = 'index.html',
        cacheMaxAge = 3600,
    } = config

    if (!validatePort(port)) {
        throw new RangeError('Invalid port number (must be 0-65535)')
    }
    if (!host.trim()) {
        throw new TypeError('host must not be empty')
    }
    if (!Number.isSafeInteger(cacheMaxAge) || cacheMaxAge < 0) {
        throw new RangeError('cacheMaxAge must be a non-negative integer')
    }

    return createStaticServer({
        name,
        distDir,
        indexFile,
        cacheMaxAge,
        port,
        host,
        openBrowser,
    })
}
