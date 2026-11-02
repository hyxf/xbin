import { createReadStream, realpathSync, statSync } from 'node:fs'
import fs from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import open from 'open'

/* =========================
 * Type Definitions
 * ========================= */

interface MimeTypeMap {
    readonly [key: string]: string
}

export interface ServerConfig {
    readonly name: string
    readonly distDir?: string
    readonly port?: number
    readonly host?: string
    readonly openBrowser?: boolean
    readonly indexFile?: string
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
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
}

/* =========================
 * Utilities
 * ========================= */

function validatePort(port: number): boolean {
    return Number.isInteger(port) && port >= 0 && port <= 65535
}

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

function getMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase()
    return MIME_TYPES[ext] || 'application/octet-stream'
}

function isPathSafe(filePath: string, baseDir: string): boolean {
    const relativePath = path.relative(baseDir, filePath)
    return (
        relativePath === '' ||
        (!path.isAbsolute(relativePath) &&
            relativePath !== '..' &&
            !relativePath.startsWith(`..${path.sep}`))
    )
}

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

    const filePath = path.resolve(distDir, relativePath)
    if (!isPathSafe(filePath, distDir)) {
        throw new RequestError(403, 'Forbidden')
    }

    const realFilePath = await fs.realpath(filePath)
    if (!isPathSafe(realFilePath, distDir)) {
        throw new RequestError(403, 'Forbidden')
    }

    return realFilePath
}

/* =========================
 * Request Handler
 * ========================= */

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

    try {
        const realFilePath = await resolveRequestFilePath(
            req.url,
            distDir,
            indexFile,
        )

        const stats = await fs.stat(realFilePath)

        if (stats.isDirectory()) {
            sendTextResponse(res, 403, 'Forbidden')
            return
        }

        const contentType = getMimeType(realFilePath)
        res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': stats.size,
            'Cache-Control': `public, max-age=${cacheMaxAge}`,
        })

        if (req.method === 'HEAD') {
            res.end()
            return
        }

        const stream = createReadStream(realFilePath)
        stream.on('error', (err: Error): void => {
            console.error('File stream error:', err)
            res.destroy(err)
        })
        stream.pipe(res)
    } catch (err) {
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
        }
    }
}

/* =========================
 * Server Core
 * ========================= */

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
        void handleRequest(req, res, realDistDir, indexFile, cacheMaxAge)
    })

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
        const address = server.address()
        if (!address || typeof address === 'string') {
            console.error('❌ Could not determine the server address')
            server.close()
            return
        }
        const actualPort = address.port
        const urlHost = host.includes(':') ? `[${host}]` : host
        const url = `http://${urlHost}:${actualPort}`
        console.log(`🚀 ${name} running at ${url}`)
        console.log(`📁 Serving: ${realDistDir}`)
        console.log('Press Ctrl+C to stop\n')

        if (openBrowser) {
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
