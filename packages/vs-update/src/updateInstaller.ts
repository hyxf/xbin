import { createHash } from 'node:crypto'
import * as fs from 'node:fs/promises'
import type { UpdateManifest } from './types.js'

export type DownloadUpdate = (
    url: string,
    onProgress?: (
        downloadedBytes: number,
        totalBytes: number | undefined,
    ) => void,
) => Promise<Buffer>

export async function downloadAndInstallUpdate(
    manifest: UpdateManifest,
    temporaryFile: string,
    download: DownloadUpdate,
    install: (file: string) => Promise<void>,
    onProgress?: (
        downloadedBytes: number,
        totalBytes: number | undefined,
    ) => void,
): Promise<void> {
    let created = false
    try {
        const contents = await download(manifest.download.url, onProgress)
        const checksum = createHash('sha256').update(contents).digest('hex')
        if (checksum !== manifest.download.sha256) {
            throw new Error(
                'The downloaded update failed SHA-256 verification.',
            )
        }
        const handle = await fs.open(temporaryFile, 'wx')
        created = true
        try {
            await handle.writeFile(contents)
        } finally {
            await handle.close()
        }
        await install(temporaryFile)
    } finally {
        if (created)
            await fs.rm(temporaryFile, { force: true }).catch(() => undefined)
    }
}
