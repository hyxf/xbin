import * as vscode from 'vscode'
import { randomUUID } from 'node:crypto'
import * as os from 'node:os'
import * as path from 'node:path'
import { UpdateService, downloadUpdate } from './updateService.js'
import { downloadAndInstallUpdate } from './updateInstaller.js'

export interface UpdateOptions {
    metadataUrl: string
    repository: string
    assetName: string
    displayName: string
}

/** 检查更新并提示用户安装。 */
export async function checkForUpdates(
    context: vscode.ExtensionContext,
    options: UpdateOptions,
): Promise<void> {
    try {
        const service = new UpdateService(options)
        const result = await service.check(
            String(context.extension.packageJSON.version),
            vscode.version,
        )
        if (result.kind === 'upToDate') {
            await vscode.window.showInformationMessage(
                `${options.displayName} is up to date (${result.currentVersion}).`,
            )
            return
        }
        const { manifest } = result.update
        const choice = await vscode.window.showInformationMessage(
            `${options.displayName} ${manifest.latestVersion} is available.`,
            'Update',
            'Cancel',
        )
        if (choice !== 'Update') return
        const file = path.join(os.tmpdir(), `vs-update-${randomUUID()}.vsix`)
        await vscode.window.withProgress(
            {
                location: vscode.ProgressLocation.Notification,
                title: `${options.displayName}: Downloading update…`,
            },
            async (progress) => {
                let previous = 0
                await downloadAndInstallUpdate(
                    manifest,
                    file,
                    downloadUpdate,
                    async (temporaryFile) => {
                        await vscode.commands.executeCommand(
                            'workbench.extensions.command.installFromVSIX',
                            [vscode.Uri.file(temporaryFile)],
                        )
                    },
                    (downloaded, total) => {
                        if (total) {
                            const percentage = (downloaded / total) * 100
                            progress.report({
                                increment: percentage - previous,
                            })
                            previous = percentage
                        }
                    },
                )
            },
        )
    } catch (error) {
        await vscode.window.showErrorMessage(
            `${options.displayName}: Unable to update: ${error instanceof Error ? error.message : String(error)}`,
        )
    }
}
