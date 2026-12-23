import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Same variable npm reads, so the lookup and the publish always talk to the same registry.
const REGISTRY = (process.env.NPM_CONFIG_REGISTRY ?? 'https://registry.npmjs.org').replace(
  /\/$/,
  ''
)
export const CHANNELS = ['release', 'preview']

const DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies']

const STABLE_VERSION = /^\d+\.\d+\.\d+$/
const PREVIEW_VERSION = /^\d+\.\d+\.\d+-preview\.\d{14}\.[0-9a-z]+$/

export function assertChannel(channel) {
  if (!CHANNELS.includes(channel)) {
    throw new Error(`--channel must be one of ${CHANNELS.join(', ')}, got "${channel}"`)
  }
}

/** Public packages of the monorepo rooted at `root`. */
export function readPublicPackages(root) {
  return readdirSync(join(root, 'packages'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const path = join(root, 'packages', entry.name)
      return { dir: entry.name, path, manifest: readJson(join(path, 'package.json')) }
    })
    .filter(({ manifest }) => !manifest.private)
    .map((pkg) => ({ ...pkg, name: pkg.manifest.name, version: pkg.manifest.version }))
}

export function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'))
}

/**
 * Every version of `name` on npm, none if the package does not exist. Anything but a definite
 * answer throws: reading an outage as "not published" would publish the wrong set of packages.
 */
export async function fetchPublishedVersions(
  name,
  { fetch = globalThis.fetch, attempts = 3, timeoutMs = 10_000, delayMs = 1_000 } = {}
) {
  let lastError
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (attempt > 1) await new Promise((resolve) => setTimeout(resolve, delayMs))
    let response
    let body
    try {
      response = await fetch(`${REGISTRY}/${name.replace('/', '%2f')}`, {
        headers: { accept: 'application/vnd.npm.install-v1+json' },
        signal: AbortSignal.timeout(timeoutMs)
      })
      if (response.ok) body = await response.json()
    } catch (error) {
      lastError = error
      continue
    }
    if (response.status === 404) return new Set()
    if (body?.versions && Object.keys(body.versions).length > 0) {
      return new Set(Object.keys(body.versions))
    }
    lastError = new Error(
      response.ok ? 'response has no versions' : `registry answered HTTP ${response.status}`
    )
  }
  throw new Error(`Could not read ${name} from npm: ${lastError.message}`, { cause: lastError })
}

/** Names of the monorepo packages that `manifest` needs at install time. */
export function internalDependencies(manifest, names) {
  const dependencies = Object.assign({}, ...DEPENDENCY_FIELDS.map((field) => manifest[field]))
  return Object.keys(dependencies).filter((name) => names.has(name))
}

/**
 * Makes `manifest` depend on exactly the packages in `names` that are published with it. A range
 * such as `^2.3.0-preview.1` would also accept a later preview built from another branch.
 */
export function pinInternalDependencies(manifest, names) {
  for (const field of DEPENDENCY_FIELDS) {
    for (const [name, range] of Object.entries(manifest[field] ?? {})) {
      // pnpm pack turns workspace:* into the exact version.
      if (names.has(name) && range.startsWith('workspace:')) manifest[field][name] = 'workspace:*'
    }
  }
}

/**
 * Names of the packages with something to publish: the version is not on npm, or a changeset just
 * changed it from `previousVersions`. The second case matters when npm already has the version the
 * changeset leads to, for example because a release was never committed back.
 */
export function pendingPackages(packages, published, previousVersions) {
  return new Set(
    packages
      .filter(
        ({ name, version }) =>
          !published.get(name).has(version) || version !== previousVersions.get(name)
      )
      .map(({ name }) => name)
  )
}

/**
 * Packages to publish. Without `requested`: every pending package. With it: those packages, plus
 * their pending internal dependencies, since the published manifest would otherwise point at a
 * version that nobody can install or that lacks the changes.
 */
export function selectPackages(packages, pending, requested = []) {
  const byName = new Map(packages.map((pkg) => [pkg.name, pkg]))

  let initial
  if (requested.length === 0) {
    initial = packages.filter(({ name }) => pending.has(name))
  } else if (requested.includes('all')) {
    initial = packages
  } else {
    initial = requested.map((wanted) => {
      const pkg = packages.find(({ name, dir }) => name === wanted || dir === wanted)
      if (!pkg) {
        const known = packages.map(({ dir }) => dir).join(', ')
        throw new Error(`Unknown package "${wanted}". Use "all" or any of: ${known}`)
      }
      return pkg
    })
  }

  const selected = new Set(initial.map(({ name }) => name))
  // A Set visits entries added during iteration, so this follows transitive dependencies too.
  for (const name of selected) {
    for (const dependency of internalDependencies(byName.get(name).manifest, byName)) {
      if (pending.has(dependency)) selected.add(dependency)
    }
  }
  return packages.filter(({ name }) => selected.has(name))
}

/**
 * `<next version>-preview.<UTC time>.<commit>`. The next version is the one in package.json when
 * npm does not have it, otherwise the following patch, so a preview never sorts below `latest`.
 */
export function previewVersion(version, publishedVersions, { commit, now = new Date() }) {
  let [base] = version.split('-')
  while (publishedVersions.has(base)) {
    const [major, minor, patch] = base.split('.').map(Number)
    base = `${major}.${minor}.${patch + 1}`
  }
  const time = now.toISOString().replace(/\D/g, '').slice(0, 14)
  // SemVer forbids numeric identifiers with a leading zero, which a short commit id can be.
  const id = /^0\d+$/.test(commit) ? `g${commit}` : commit
  return `${base}-preview.${time}.${id}`
}

/**
 * Last check before a tarball reaches npm. The tarball was built from code this job does not
 * trust, so nothing about it is taken on faith.
 */
export function assertPublishable(manifest, { channel, trustedPackages }) {
  const { name, version } = manifest
  const trusted = trustedPackages.find((pkg) => pkg.name === name)
  if (!trusted) throw new Error(`"${name}" is not a public package of this repository`)

  const expected = channel === 'release' ? STABLE_VERSION : PREVIEW_VERSION
  if (!expected.test(version)) {
    throw new Error(`${name}@${version} is not a valid version for the ${channel} channel`)
  }
  // A release is packed from the same commit, so any other version means the tarball was altered.
  if (channel === 'release' && version !== trusted.version) {
    throw new Error(`${name}@${version} does not match package.json (${trusted.version})`)
  }
  // npm lets these fields override the dist-tag and registry that publish.mjs asks for.
  const { access, ...overrides } = manifest.publishConfig ?? {}
  if ('tag' in manifest) overrides.tag = manifest.tag
  if (Object.keys(overrides).length > 0) {
    throw new Error(`${name}@${version} overrides publish settings: ${JSON.stringify(overrides)}`)
  }
  for (const [dependency, range] of Object.entries(manifest.dependencies ?? {})) {
    if (range.startsWith('workspace:')) {
      throw new Error(`${name}@${version} still depends on ${dependency}@${range}`)
    }
  }
}

/** Orders `[{ manifest }]` so that a package comes after the internal packages it depends on. */
export function sortByDependencies(items) {
  const byName = new Map(items.map((item) => [item.manifest.name, item]))
  const sorted = new Set()
  const visit = (item, path = []) => {
    const { name } = item.manifest
    if (path.includes(name)) throw new Error(`Circular dependency: ${[...path, name].join(' -> ')}`)
    for (const dependency of internalDependencies(item.manifest, byName)) {
      visit(byName.get(dependency), [...path, name])
    }
    sorted.add(item)
  }
  items.forEach((item) => visit(item))
  return [...sorted]
}
