import { Command, InvalidArgumentError, Option } from 'commander'
import { startServer, type ServerConfig } from './index.js'

/** Server configuration plus the labels and legacy defaults used by Commander. */
export interface CLIConfig extends ServerConfig {
    readonly description?: string
    /** @deprecated Use `port` instead. */
    readonly defaultPort?: string
    /** @deprecated Use `host` instead. */
    readonly defaultHost?: string
}

interface CLIOptions {
    readonly port: number
    readonly host: string
    readonly openBrowser: boolean
}

/** Convert a CLI port argument to a number and reject values outside the TCP range. */
function parsePort(value: string): number {
    const port = Number(value)
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new InvalidArgumentError(
            'port must be an integer from 0 to 65535',
        )
    }
    return port
}

/** Build the CLI command from configuration so parsing stays separate from the server API. */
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

/** Parse process-style argv and return normalized server options. */
function parseCLIOptions(
    program: Command,
    argv: readonly string[],
): CLIOptions {
    // Commander expects process-style argv: executable, script, then user arguments.
    program.parse([...argv])

    const options = program.opts<{
        port: number
        host: string
        open: boolean
    }>()
    return { port: options.port, host: options.host, openBrowser: options.open }
}

/** Print a Commander-formatted error and terminate the CLI with failure. */
function reportCLIError(program: Command, err: unknown): never {
    program.error(err instanceof Error ? err.message : String(err))
    return process.exit(1)
}

/**
 * Parse process-style argv with Commander and start the server.
 * Signal handlers are installed for this CLI call and removed when the server closes.
 */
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

    /** Remove process listeners and cancel the forced-shutdown timer once. */
    const cleanup = (): void => {
        if (handlersRemoved) return
        handlersRemoved = true
        process.off('SIGINT', onSigint)
        process.off('SIGTERM', onSigterm)
        if (shutdownTimer) clearTimeout(shutdownTimer)
    }

    /** Stop accepting requests, then force-close remaining connections after a grace period. */
    const shutdown = (signal: string): void => {
        if (shuttingDown) return
        shuttingDown = true
        console.log(`\n👋 Received ${signal}, shutting down...`)
        shutdownTimer = setTimeout((): void => {
            // Active requests get a short grace period before their connections are closed.
            console.error('❌ Forced shutdown after timeout')
            server.closeAllConnections()
            process.exitCode = 1
        }, 5000)

        server.close((err): void => {
            // The close callback runs after existing connections have drained.
            cleanup()
            if (err) {
                console.error(`❌ Could not close server: ${err.message}`)
                process.exitCode = 1
                return
            }
            console.log('✅ Server closed gracefully')
        })
    }

    /** Handle Ctrl+C using the shared graceful shutdown path. */
    const onSigint = (): void => shutdown('SIGINT')
    /** Handle service-manager termination using the shared graceful shutdown path. */
    const onSigterm = (): void => shutdown('SIGTERM')

    // Manual server.close() calls must also release the process-level listeners.
    server.once('close', cleanup)
    // A bind failure leaves no listener to shut down and should produce a failing CLI exit code.
    server.on('error', (): void => {
        if (server.listening) return
        cleanup()
        process.exitCode = 1
    })

    process.once('SIGINT', onSigint)
    process.once('SIGTERM', onSigterm)

    return server
}
