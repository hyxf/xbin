import * as vscode from 'vscode'
import { randomUUID } from 'node:crypto'
import * as os from 'node:os'
import * as path from 'node:path'
import type { AvailableUpdate } from './types.js'
import { downloadAndInstallUpdate } from './updateInstaller.js'
import {
    downloadUpdate,
    shouldSkipAutomaticUpdate,
    UpdateService,
} from './updateService.js'

export interface UpdateOptions {
    metadataUrl: string
    repository: string
    assetName: string
    displayName: string
    command: string
    configurationSection: string
    statePrefix: string
}
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1_000
const STARTUP_DELAY_MS = 15_000

export function activateUpdateFeature(
    context: vscode.ExtensionContext,
    options: UpdateOptions,
): void {
    const service = new UpdateService(options)
    const lastCheckAt = `${options.statePrefix}.lastCheckAt`
    const ignoredVersion = `${options.statePrefix}.ignoredVersion`
    let checking = false
    const check = async (manual: boolean): Promise<void> => {
        if (checking) {
            return
        }
        checking = true
        try {
            const currentVersion = String(context.extension.packageJSON.version)
            const result = manual
                ? await vscode.window.withProgress(
                      {
                          location: vscode.ProgressLocation.Notification,
                          title: `${options.displayName}: Checking for updates…`,
                      },
                      () => service.check(currentVersion, vscode.version),
                  )
                : await service.check(currentVersion, vscode.version)
            await context.globalState.update(lastCheckAt, Date.now())
            if (result.kind === 'upToDate') {
                if (manual) {
                    await vscode.window.showInformationMessage(
                        `${options.displayName} is up to date (${result.currentVersion}).`,
                    )
                }
                return
            }
            if (
                !manual &&
                shouldSkipAutomaticUpdate(
                    result.update,
                    context.globalState.get<string>(ignoredVersion),
                )
            ) {
                return
            }
            await showUpdate(context, result.update, options, ignoredVersion)
        } catch (error) {
            if (manual) {
                await vscode.window.showErrorMessage(
                    `${options.displayName}: Unable to check for updates: ${error instanceof Error ? error.message : String(error)}`,
                )
            }
        } finally {
            checking = false
        }
    }
    context.subscriptions.push(
        vscode.commands.registerCommand(options.command, () => check(true)),
    )
    if (
        vscode.workspace
            .getConfiguration(options.configurationSection)
            .get<boolean>('enabled', true) &&
        vscode.workspace
            .getConfiguration(options.configurationSection)
            .get<boolean>('autoCheck', true) &&
        !wasCheckedRecently(context, lastCheckAt)
    ) {
        const timer = setTimeout(() => void check(false), STARTUP_DELAY_MS)
        context.subscriptions.push({ dispose: () => clearTimeout(timer) })
    }
}

async function showUpdate(
    context: vscode.ExtensionContext,
    update: AvailableUpdate,
    options: UpdateOptions,
    ignoredVersion: string,
): Promise<void> {
    const { manifest, currentVersion, mandatory } = update
    const message = `${options.displayName} ${manifest.latestVersion} is available (current: ${currentVersion}).`
    const messageOptions: vscode.MessageOptions = mandatory
        ? {
              modal: true,
              detail: 'Your installed version is no longer supported.',
          }
        : { modal: false }
    const choice = await vscode.window.showInformationMessage(
        message,
        messageOptions,
        ...updateActions(mandatory),
    )
    if (choice === 'Upgrade Now') {
        await installUpdate(update, options)
    } else if (choice === 'View Release Notes') {
        await vscode.env.openExternal(vscode.Uri.parse(manifest.releaseNotes))
    } else if (choice === 'Ignore This Version') {
        await context.globalState.update(ignoredVersion, manifest.latestVersion)
    }
}

function updateActions(mandatory: boolean): readonly string[] {
    return mandatory
        ? ['Upgrade Now', 'View Release Notes']
        : ['Upgrade Now', 'View Release Notes', 'Later', 'Ignore This Version']
}

async function installUpdate(
    update: AvailableUpdate,
    options: UpdateOptions,
): Promise<void> {
    const { manifest } = update
    const temporaryFile = path.join(
        os.tmpdir(),
        `vs-update-${randomUUID()}.vsix`,
    )
    try {
        await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: `${options.displayName}: Downloading ${manifest.download.fileName}…`,
                cancellable: false,
            },
            async (progress) => {
                let lastProgress = 0
                await downloadAndInstallUpdate(
                    manifest,
                    temporaryFile,
                    downloadUpdate,
                    async (file) => {
                        await vscode.commands.executeCommand(
                            'workbench.extensions.command.installFromVSIX',
                            [vscode.Uri.file(file)],
                        )
                    },
                    (downloadedBytes, totalBytes) => {
                        const percentage =
                            totalBytes === undefined
                                ? undefined
                                : (downloadedBytes / totalBytes) * 100
                        progress.report({
                            message:
                                percentage === undefined
                                    ? formatBytes(downloadedBytes)
                                    : `${Math.round(percentage)}%`,
                            ...(percentage === undefined
                                ? {}
                                : { increment: percentage - lastProgress }),
                        })
                        if (percentage !== undefined) {
                            lastProgress = percentage
                        }
                    },
                )
            },
        )
    } catch (error) {
        await vscode.window.showErrorMessage(
            `${options.displayName}: Unable to install the update: ${error instanceof Error ? error.message : String(error)}`,
        )
    }
}

function formatBytes(bytes: number): string {
    if (bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function wasCheckedRecently(
    context: vscode.ExtensionContext,
    lastCheckAt: string,
): boolean {
    const lastCheck = context.globalState.get<number>(lastCheckAt, 0)
    return Date.now() - lastCheck < CHECK_INTERVAL_MS
}
