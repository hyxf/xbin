import { Command } from 'commander'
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

interface ServerConfig {
    readonly name: string
    readonly description: string
    readonly distDir?: string
    readonly defaultPort?: string
    readonly defaultHost?: string
    readonly indexFile?: string
    readonly cacheMaxAge?: number
}

interface CLIConfig {
    readonly name: string
    readonly description: string
    readonly defaultPort: string
    readonly defaultHost: string
}

interface ParsedCLIOptions {
    readonly port: number
    readonly host: string
    readonly openBrowser: boolean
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

/* =========================
 * CLI Parser
 * ========================= */

function parseCLI(config: CLIConfig): ParsedCLIOptions {
    const { name, description, defaultPort, defaultHost } = config

    const program = new Command()

    program
        .name(name)
        .description(description)
        .option(
            '-p, --port <number>',
            'port to listen on (0 selects a random available port)',
            defaultPort,
        )
        .option('-H, --host <string>', 'host to bind to', defaultHost)
        .option('--no-open', 'do not open browser automatically')
        .parse(process.argv)

    const options = program.opts<{
        port: string
        host: string
        open: boolean
    }>()
    const port = Number(options.port)

    if (!validatePort(port)) {
        console.error('❌ Invalid port number (must be 0-65535)')
        process.exit(1)
    }

    return {
        port,
        host: options.host,
        openBrowser: options.open,
    }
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
    try {
        let urlPath: string
        try {
            urlPath = decodeURIComponent(
                new URL(req.url ?? '/', 'http://localhost').pathname,
            )
        } catch {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end('Bad Request')
            return
        }

        const relativePath =
            urlPath === '/' ? indexFile : urlPath.replace(/^\//, '')
        if (relativePath.includes('\0')) {
            res.writeHead(400, { 'Content-Type': 'text/plain' })
            res.end('Bad Request')
            return
        }
        const filePath = path.resolve(distDir, relativePath)

        if (!isPathSafe(filePath, distDir)) {
            res.writeHead(403, { 'Content-Type': 'text/plain' })
            res.end('Forbidden')
            return
        }

        const realFilePath = await fs.realpath(filePath)
        if (!isPathSafe(realFilePath, distDir)) {
            res.writeHead(403, { 'Content-Type': 'text/plain' })
            res.end('Forbidden')
            return
        }

        const stats = await fs.stat(realFilePath)

        if (stats.isDirectory()) {
            res.writeHead(403, { 'Content-Type': 'text/plain' })
            res.end('Forbidden')
            return
        }

        const contentType = getMimeType(realFilePath)
        res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': stats.size,
            'Cache-Control': `public, max-age=${cacheMaxAge}`,
        })

        const stream = createReadStream(realFilePath)
        stream.on('error', (err: Error): void => {
            console.error('File stream error:', err)
            res.destroy(err)
        })
        stream.pipe(res)
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
            res.writeHead(404, { 'Content-Type': 'text/plain' })
            res.end('Not Found')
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
        const error = err as Error
        console.error(`❌ ${error.message}`)
        console.error('Please run "npm run build" first')
        process.exit(1)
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
        process.exit(1)
    })

    server.listen(port, host, (): void => {
        const address = server.address()
        if (!address || typeof address === 'string') {
            console.error('❌ Could not determine the server address')
            server.close()
            process.exit(1)
            return
        }
        const actualPort = address.port
        const url = `http://${host}:${actualPort}`
        console.log(`🚀 ${name} running at ${url}`)
        console.log(`📁 Serving: ${realDistDir}`)
        console.log('Press Ctrl+C to stop\n')

        if (openBrowser) {
            void open(url).catch((err: Error): void => {
                console.warn(`⚠️  Could not open browser: ${err.message}`)
            })
        }
    })

    const shutdown = (signal: string): void => {
        console.log(`\n👋 Received ${signal}, shutting down...`)
        server.close((): void => {
            console.log('✅ Server closed gracefully')
            process.exit(0)
        })

        setTimeout((): void => {
            console.error('❌ Forced shutdown after timeout')
            process.exit(1)
        }, 5000)
    }

    process.on('SIGINT', (): void => shutdown('SIGINT'))
    process.on('SIGTERM', (): void => shutdown('SIGTERM'))

    return server
}

/* =========================
 * Main Entry
 * ========================= */

export function startServer(config: ServerConfig): void {
    const {
        name,
        description,
        distDir = path.resolve(
            path.dirname(fileURLToPath(import.meta.url)),
            '../dist',
        ),
        defaultPort = '3000',
        defaultHost = '127.0.0.1',
        indexFile = 'index.html',
        cacheMaxAge = 3600,
    } = config

    const cliOptions = parseCLI({
        name,
        description,
        defaultPort,
        defaultHost,
    })

    createStaticServer({
        name,
        distDir,
        indexFile,
        cacheMaxAge,
        ...cliOptions,
    })
}
