export {
    UpdateService,
    downloadUpdate,
    parseUpdateManifest,
} from './updateService.js'
export type {
    UpdateServiceOptions,
    NetworkOptions,
    ReleaseLocations,
    ReleasePolicy,
} from './updateService.js'
export { downloadAndInstallUpdate } from './updateInstaller.js'
export type { DownloadUpdate } from './updateInstaller.js'
export type * from './types.js'
