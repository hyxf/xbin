import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const packageJson = JSON.parse(
    readFileSync(
        new URL('../packages/vs-update/package.json', import.meta.url),
        'utf8',
    ),
)
const version = packageJson.version
if (
    typeof version !== 'string' ||
    !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)
) {
    throw new Error(
        'packages/vs-update/package.json must contain a valid release version.',
    )
}
const tag = `vs-update-v${version}`
const git = (...args) =>
    execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()

if (git('status', '--porcelain')) {
    throw new Error(
        'Commit or stash all changes before creating a release tag.',
    )
}
if (git('tag', '--list', tag)) {
    throw new Error(`Tag ${tag} already exists locally.`)
}
const branch = git('branch', '--show-current')
if (!branch) throw new Error('Check out a branch before releasing.')
const upstream = git(
    'rev-parse',
    '--abbrev-ref',
    '--symbolic-full-name',
    '@{upstream}',
)
if (git('rev-parse', 'HEAD') !== git('rev-parse', upstream)) {
    throw new Error(
        'Push the current branch and synchronize it with its upstream before releasing.',
    )
}
console.log(`Creating and pushing ${tag} to origin.`)
git('tag', tag)
try {
    git('push', 'origin', `refs/tags/${tag}`)
} catch (error) {
    console.error(
        `Push failed. Local tag ${tag} remains; inspect it before retrying.`,
    )
    throw error
}
console.log(
    `Pushed ${tag}; the vs-update release workflow will publish the package.`,
)
