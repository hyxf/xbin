import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const packageFile = new URL(
    '../packages/vs-update/package.json',
    import.meta.url,
)
const increment = process.argv[2] ?? 'patch'
if (
    !['patch', 'minor', 'major'].includes(increment) ||
    process.argv.length > 3
) {
    throw new Error('Usage: pnpm release:vs-update [patch|minor|major]')
}
const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
if (git('status', '--porcelain')) {
    throw new Error('Commit or stash all changes before releasing.')
}
const branch = git('branch', '--show-current')
if (!branch) throw new Error('Check out a branch before releasing.')
const upstream = git(
    'rev-parse',
    '--abbrev-ref',
    '--symbolic-full-name',
    '@{upstream}',
)
if (
    upstream !== `origin/${branch}` ||
    git('rev-parse', 'HEAD') !== git('rev-parse', upstream)
) {
    throw new Error(
        'The branch must be synchronized with its origin upstream before releasing.',
    )
}
const source = readFileSync(packageFile, 'utf8')
const packageJson = JSON.parse(source)
const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(
    packageJson.version,
)
if (!match)
    throw new Error(
        'The current package version must be a stable semantic version.',
    )
let [, major, minor, patch] = match.map(Number)
if (increment === 'major') {
    major++
    minor = 0
    patch = 0
} else if (increment === 'minor') {
    minor++
    patch = 0
} else patch++
const version = `${major}.${minor}.${patch}`
const tag = `vs-update-v${version}`
if (git('tag', '--list', tag))
    throw new Error(`Tag ${tag} already exists locally.`)
const updated = source.replace(
    /("version"\s*:\s*")[^"]+("\s*[,}])/,
    (_match, prefix, suffix) => `${prefix}${version}${suffix}`,
)
if (updated === source) throw new Error('Could not update the package version.')
writeFileSync(packageFile, updated)
console.log(`Bumped @hyxf/vs-update to ${version}.`)
try {
    git('add', 'packages/vs-update/package.json')
    git('commit', '-m', `chore: release vs-update ${version}`)
    git('tag', tag)
    git(
        'push',
        '--atomic',
        'origin',
        `HEAD:refs/heads/${branch}`,
        `refs/tags/${tag}`,
    )
} catch (error) {
    console.error(
        'Release failed. Inspect the working tree, commit, and tag before retrying; no automatic rollback was performed.',
    )
    throw error
}
console.log(
    `Pushed ${tag}; the vs-update release workflow will publish the package.`,
)
