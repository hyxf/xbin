import { Command, InvalidArgumentError, Option } from 'commander'
import { startServer, type ServerConfig } from './index.js'

export interface CLIConfig extends ServerConfig {
    readonly description?: string
    readonly defaultPort?: string
    readonly defaultHost?: string
}

interface CLIOptions {
    readonly port: number
    readonly host: string
    readonly openBrowser: boolean
}

function parsePort(value: string): number {
    const port = Number(value)
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new InvalidArgumentError(
            'port must be an integer from 0 to 65535',
        )
    }
    return port
}

function createCLICommand(config: CLIConfig): Command {
    return new Command()
        .name(config.name)
        .description(config.description ?? '')
        .option(
            '-p, --port <number>',
            'port to listen on (0 selects a random available port)',
            parsePort,
            Number(config.port ?? config.defaultPort ?? 3000),
        )
        .option(
            '-H, --host <string>',
            'host to bind to',
            config.host ?? config.defaultHost ?? '127.0.0.1',
        )
        .addOption(
            new Option(
                '--no-open',
                'do not open browser automatically',
            ).default(config.openBrowser ?? true),
        )
}

function parseCLIOptions(
    program: Command,
    argv: readonly string[],
): CLIOptions {
    program.parse([...argv])

    const options = program.opts<{
        port: number
        host: string
        open: boolean
    }>()
    return { port: options.port, host: options.host, openBrowser: options.open }
}

function reportCLIError(program: Command, err: unknown): never {
    program.error(err instanceof Error ? err.message : String(err))
    return process.exit(1)
}

/** Start a server using options parsed from the supplied or current arguments. */
export function startServerFromCLI(
    config: CLIConfig,
    argv: readonly string[] = process.argv,
): ReturnType<typeof startServer> {
    const program = createCLICommand(config)
    let options: CLIOptions
    try {
        options = parseCLIOptions(program, argv)
    } catch (err) {
        return reportCLIError(program, err)
    }

    let server: ReturnType<typeof startServer>
    try {
        server = startServer({ ...config, ...options })
    } catch (err) {
        return reportCLIError(program, err)
    }

    let shuttingDown = false
    let shutdownTimer: NodeJS.Timeout | undefined
    let handlersRemoved = false

    const cleanup = (): void => {
        if (handlersRemoved) return
        handlersRemoved = true
        process.off('SIGINT', onSigint)
        process.off('SIGTERM', onSigterm)
        if (shutdownTimer) clearTimeout(shutdownTimer)
    }

    const shutdown = (signal: string): void => {
        if (shuttingDown) return
        shuttingDown = true
        console.log(`\n👋 Received ${signal}, shutting down...`)
        shutdownTimer = setTimeout((): void => {
            console.error('❌ Forced shutdown after timeout')
            server.closeAllConnections()
            process.exitCode = 1
        }, 5000)

        server.close((err): void => {
            cleanup()
            if (err) {
                console.error(`❌ Could not close server: ${err.message}`)
                process.exitCode = 1
                return
            }
            console.log('✅ Server closed gracefully')
        })
    }

    const onSigint = (): void => shutdown('SIGINT')
    const onSigterm = (): void => shutdown('SIGTERM')

    server.once('close', cleanup)
    server.on('error', (): void => {
        if (server.listening) return
        cleanup()
        process.exitCode = 1
    })

    process.once('SIGINT', onSigint)
    process.once('SIGTERM', onSigterm)

    return server
}
