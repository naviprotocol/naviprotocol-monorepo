// Publishes the tarballs that pack.mjs built. In GitHub Actions npm authenticates through OIDC
// (trusted publishing), so there is no token to pass in.
//
//   node scripts/release/publish.mjs --channel release|preview --dir <dir> [--dry-run]
//
// Safe to run again after a partial failure: versions already on npm are skipped.
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import {
  assertChannel,
  assertPublishable,
  fetchPublishedVersions,
  readJson,
  readPublicPackages,
  sortByDependencies
} from './lib.mjs'

const { values } = parseArgs({
  options: {
    channel: { type: 'string' },
    dir: { type: 'string' },
    'dry-run': { type: 'boolean', default: false }
  }
})
const { channel } = values
assertChannel(channel)
if (!values.dir) throw new Error('--dir is required')

// The checkout this script belongs to, not the one that was packed, decides what may be published.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const dir = resolve(values.dir)
const trustedPackages = readPublicPackages(root)

// Unpack like npm does, ignoring the name of the top directory, and publish the result. Publishing
// the tarball itself would let one with two package.json files show npm a different one.
const unpacked = mkdtempSync(join(tmpdir(), 'publish-'))
const tarballs = readdirSync(dir)
  .filter((file) => file.endsWith('.tgz'))
  .map((file) => {
    // Without the extension: npm takes a path ending in .tgz for a file.
    const path = join(unpacked, basename(file, '.tgz'))
    mkdirSync(path)
    execFileSync('tar', ['-xzf', join(dir, file), '-C', path, '--strip-components=1'])
    return { path, manifest: readJson(join(path, 'package.json')) }
  })
if (tarballs.length === 0) throw new Error(`No tarballs in ${dir}`)

// Check everything before publishing anything: npm versions cannot be taken back.
for (const { manifest } of tarballs) assertPublishable(manifest, { channel, trustedPackages })
const onNpm = new Map(
  await Promise.all(
    tarballs.map(async ({ manifest: { name } }) => [name, await fetchPublishedVersions(name)])
  )
)
const missing = [...onNpm.keys()].filter((name) => onNpm.get(name).size === 0)
if (missing.length > 0 && !values['dry-run']) {
  throw new Error(
    `Not on npm yet: ${missing.join(', ')}. Trusted publishing cannot create a package: publish ` +
      'its first version by hand, then add its trusted publisher (see RELEASING.md)'
  )
}

const published = []
for (const { path, manifest } of sortByDependencies(tarballs)) {
  const id = `${manifest.name}@${manifest.version}`
  if (onNpm.get(manifest.name).has(manifest.version)) {
    console.log(`Skipping ${id}: already on npm`)
    continue
  }
  const args = ['publish', path, '--access', 'public', '--ignore-scripts']
  if (channel === 'preview') {
    // Provenance would name the commit of the workflow run (main), not the branch that was built.
    // The commit is in the version instead.
    args.push('--tag', 'preview', '--provenance=false')
  }
  // Releases pass no --tag on purpose: npm then refuses to move `latest` to a lower version.
  if (values['dry-run']) args.push('--dry-run')
  execFileSync('npm', args, { cwd: root, stdio: 'inherit' })
  published.push(id)
}

if (process.env.GITHUB_STEP_SUMMARY && published.length > 0) {
  const title = values['dry-run'] ? `Would publish to ${channel}` : `Published to ${channel}`
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### ${title}\n\n\`\`\`bash\npnpm add ${published.join(' ')}\n\`\`\`\n`
  )
}
