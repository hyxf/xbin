import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, writeFile, access, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import {
    UpdateService,
    parseUpdateManifest,
    downloadUpdate,
    shouldSkipAutomaticUpdate,
} from '../dist/updateService.js'
import { downloadAndInstallUpdate } from '../dist/updateInstaller.js'

const options = {
    metadataUrl: 'https://example.com/stable.json?channel=stable',
    repository: 'example/my-extension',
    assetName: 'my-extension',
    displayName: 'My Extension',
}
function manifest(version = '1.2.0') {
    return JSON.stringify({
        schemaVersion: 1,
        channel: 'stable',
        latestVersion: version,
        minimumSupportedVersion: '1.0.0',
        publishedAt: '2026-09-20T10:00:00.000Z',
        releaseNotes: `https://github.com/example/my-extension/releases/tag/v${version}`,
        download: {
            url: `https://github.com/example/my-extension/releases/download/v${version}/my-extension-${version}.vsix`,
            fileName: `my-extension-${version}.vsix`,
            sha256: 'a'.repeat(64),
        },
        compatibility: { vscode: '>=1.90.0' },
    })
}
test('checks versions, compatibility, and preserves metadata query parameters', async () => {
    let requestUrl
    const service = new UpdateService({
        ...options,
        request: async (url) => {
            requestUrl = new URL(url)
            return { status: 200, body: manifest() }
        },
    })
    const result = await service.check('0.9.0', '1.95.0')
    assert.equal(result.kind, 'available')
    assert.equal(result.update.mandatory, true)
    assert.equal(shouldSkipAutomaticUpdate(result.update, '1.2.0'), false)
    const optional = await service.check('1.0.0', '1.95.0')
    assert.equal(shouldSkipAutomaticUpdate(optional.update, '1.2.0'), true)
    assert.equal(shouldSkipAutomaticUpdate(optional.update, '1.1.0'), false)
    assert.equal(requestUrl.searchParams.get('channel'), 'stable')
    assert.ok(requestUrl.searchParams.has('t'))
    assert.equal((await service.check('1.2.0', '1.95.0')).kind, 'upToDate')
    await assert.rejects(service.check('1.0.0', '1.80.0'), /requires VS Code/)
})
test('rejects malformed and untrusted manifests', () => {
    assert.throws(() => parseUpdateManifest('{', options), /invalid JSON/)
    assert.throws(
        () =>
            parseUpdateManifest(
                manifest().replace(
                    'https://github.com/',
                    'https://evil.example/',
                ),
                options,
            ),
        /untrusted/,
    )
    assert.throws(
        () =>
            parseUpdateManifest(
                manifest().replace('>=1.90.0', 'bad range'),
                options,
            ),
        /compatibility/,
    )
    assert.throws(
        () =>
            new UpdateService({
                ...options,
                metadataUrl: 'http://example.com',
            }),
        /HTTPS/,
    )
})
test('verifies, installs and cleans up the VSIX; never deletes an existing file', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'vs-update-test-'))
    const file = path.join(dir, 'update.vsix')
    const contents = Buffer.from('vsix content')
    const update = parseUpdateManifest(manifest(), options)
    update.download.sha256 = createHash('sha256').update(contents).digest('hex')
    try {
        let installed
        await downloadAndInstallUpdate(
            update,
            file,
            async () => contents,
            async (p) => {
                installed = await readFile(p)
            },
        )
        assert.deepEqual(installed, contents)
        await assert.rejects(access(file))
        await assert.rejects(
            downloadAndInstallUpdate(
                update,
                file,
                async () => Buffer.from('bad'),
                async () => assert.fail(),
            ),
            /SHA-256/,
        )
        await writeFile(file, 'existing')
        await assert.rejects(
            downloadAndInstallUpdate(
                update,
                file,
                async () => contents,
                async () => assert.fail(),
            ),
            /EEXIST/,
        )
        assert.equal(await readFile(file, 'utf8'), 'existing')
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
})

test('accepts configured release URLs and rejects any mismatch or insecure URL', async () => {
    const releaseLocations = (version) => ({
        fileName: `extension-${version}.vsix`,
        downloadUrl: `https://downloads.example.com/v${version}/extension-${version}.vsix`,
        releaseNotesUrl: `https://docs.example.com/releases/${version}`,
    })
    const locations = releaseLocations('1.2.0')
    const data = JSON.parse(manifest())
    data.download.url = locations.downloadUrl
    data.download.fileName = locations.fileName
    data.releaseNotes = locations.releaseNotesUrl
    let requestedUrl
    const service = new UpdateService({
        metadataUrl: 'https://updates.example.com/feed?channel=stable',
        displayName: 'Extension',
        releaseLocations,
        cacheBust: false,
        request: async (url) => {
            requestedUrl = url
            return { status: 200, body: JSON.stringify(data) }
        },
    })
    assert.equal((await service.check('1.0.0', '1.95.0')).kind, 'available')
    assert.equal(
        requestedUrl,
        'https://updates.example.com/feed?channel=stable',
    )
    data.download.url = 'https://evil.example/extension.vsix'
    assert.throws(
        () => parseUpdateManifest(JSON.stringify(data), { releaseLocations }),
        /untrusted/,
    )
    assert.throws(
        () =>
            parseUpdateManifest(JSON.stringify(data), {
                releaseLocations: () => ({
                    ...locations,
                    downloadUrl: 'http://example.com/a.vsix',
                }),
            }),
        /HTTPS/,
    )
    assert.throws(
        () => new UpdateService({ ...options, maxRedirects: -1 }),
        /maxRedirects/,
    )
    assert.throws(
        () => new UpdateService({ ...options, releaseLocations }),
        /either/,
    )
    await assert.rejects(
        downloadUpdate('http://example.com/update.vsix'),
        /HTTPS/,
    )
    await assert.rejects(
        downloadUpdate('https://example.com/update.vsix', undefined, {
            maxDownloadBytes: 0,
        }),
        /maxDownloadBytes/,
    )
})
