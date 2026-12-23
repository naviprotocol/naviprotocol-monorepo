// Builds the tarballs to publish. Runs in the monorepo to pack (the current directory), which may
// be a branch older than this script. Holds no credentials: publish.mjs does the publishing.
//
//   node scripts/release/pack.mjs --channel release --out <dir>
//   node scripts/release/pack.mjs --channel preview --out <dir> [--packages lending,multiply|all]
//
// The preview channel rewrites package.json, CHANGELOG.md and .changeset in the working tree.
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
  assertChannel,
  fetchPublishedVersions,
  pendingPackages,
  pinInternalDependencies,
  previewVersion,
  readPublicPackages,
  selectPackages
} from './lib.mjs'

const { values } = parseArgs({
  options: {
    channel: { type: 'string' },
    packages: { type: 'string', default: '' },
    out: { type: 'string' }
  }
})
const { channel } = values
assertChannel(channel)
if (!values.out) throw new Error('--out is required')

const root = process.cwd()
const out = resolve(values.out)
const requested = values.packages.split(/[\s,]+/).filter(Boolean)
if (channel === 'release' && requested.length > 0) {
  throw new Error('--packages only applies to previews; a release publishes every new version')
}

const run = (command, args) => execFileSync(command, args, { cwd: root, stdio: 'inherit' })

const previousVersions = new Map(readPublicPackages(root).map((pkg) => [pkg.name, pkg.version]))
// Apply pending changesets first, so a preview is numbered after the version it will become.
if (channel === 'preview') run('pnpm', ['changeset', 'version'])

const packages = readPublicPackages(root)
const published = new Map(
  await Promise.all(packages.map(async ({ name }) => [name, await fetchPublishedVersions(name)]))
)
const pending = pendingPackages(packages, published, previousVersions)
const selected = selectPackages(packages, pending, requested)

if (selected.length === 0 && channel === 'preview') {
  throw new Error(
    'Nothing to preview: no pending changeset and every version is already on npm. ' +
      'Name the packages with --packages, or add a changeset'
  )
}

if (channel === 'preview') {
  const commit = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], { cwd: root })
    .toString()
    .trim()
  const now = new Date()
  const names = new Set(selected.map(({ name }) => name))
  for (const pkg of selected) {
    pkg.version = previewVersion(pkg.version, published.get(pkg.name), { commit, now })
    pkg.manifest.version = pkg.version
    pinInternalDependencies(pkg.manifest, names)
    writeFileSync(join(pkg.path, 'package.json'), `${JSON.stringify(pkg.manifest, null, 2)}\n`)
  }
}

if (selected.length > 0) {
  mkdirSync(out, { recursive: true })
  // Build after the versions are final: lending compiles its package.json version into dist.
  run('pnpm', ['exec', 'turbo', 'run', 'build', ...selected.map(({ name }) => `--filter=${name}`)])
  for (const { path } of selected) run('pnpm', ['-C', path, 'pack', '--pack-destination', out])
}

const list = selected.map(({ name, version }) => `${name}@${version}`)
console.log(list.length > 0 ? `Packed:\n${list.join('\n')}` : 'Every version is already on npm')
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `count=${list.length}\n`)
}
if (process.env.GITHUB_STEP_SUMMARY && list.length > 0) {
  const lines = list.map((item) => `- \`${item}\``).join('\n')
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Packed for ${channel}\n\n${lines}\n`)
}
