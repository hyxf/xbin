import { Command } from 'commander'
import { startServer, type ServerConfig } from './index.js'

export interface CLIConfig extends ServerConfig {
    readonly description?: string
    readonly defaultPort?: string
    readonly defaultHost?: string
}

/** Start a server using options parsed from the current process arguments. */
export function startServerFromCLI(config: CLIConfig) {
    const program = new Command()
        .name(config.name)
        .description(config.description ?? '')
        .option(
            '-p, --port <number>',
            'port to listen on (0 selects a random available port)',
            String(config.port ?? config.defaultPort ?? 3000),
        )
        .option(
            '-H, --host <string>',
            'host to bind to',
            config.host ?? config.defaultHost ?? '127.0.0.1',
        )
        .option('--no-open', 'do not open browser automatically')

    program.setOptionValue('open', config.openBrowser ?? true)
    program.parse(process.argv)

    const options = program.opts<{
        port: string
        host: string
        open: boolean
    }>()

    const server = startServer({
        ...config,
        port: Number(options.port),
        host: options.host,
        openBrowser: options.open,
    })

    let shuttingDown = false
    let shutdownTimer: NodeJS.Timeout | undefined

    const removeSignalHandlers = (): void => {
        process.off('SIGINT', onSigint)
        process.off('SIGTERM', onSigterm)
    }

    const shutdown = (signal: string): void => {
        if (shuttingDown) return
        shuttingDown = true
        removeSignalHandlers()
        console.log(`\n👋 Received ${signal}, shutting down...`)
        server.close((err): void => {
            if (shutdownTimer) clearTimeout(shutdownTimer)
            if (err) {
                console.error(`❌ Could not close server: ${err.message}`)
                process.exitCode = 1
                return
            }
            console.log('✅ Server closed gracefully')
        })

        shutdownTimer = setTimeout((): void => {
            console.error('❌ Forced shutdown after timeout')
            server.closeAllConnections()
            process.exitCode = 1
        }, 5000)
    }

    const onSigint = (): void => shutdown('SIGINT')
    const onSigterm = (): void => shutdown('SIGTERM')

    server.on('error', (): void => {
        if (server.listening) return
        removeSignalHandlers()
        if (shutdownTimer) clearTimeout(shutdownTimer)
        process.exitCode = 1
    })

    process.once('SIGINT', onSigint)
    process.once('SIGTERM', onSigterm)

    return server
}
