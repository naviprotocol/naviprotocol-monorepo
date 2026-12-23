import { describe, expect, it, vi } from 'vitest'
import {
  assertPublishable,
  fetchPublishedVersions,
  pendingPackages,
  pinInternalDependencies,
  previewVersion,
  selectPackages,
  sortByDependencies
} from '../../scripts/release/lib.mjs'

const pkg = (dir, version, dependencies = {}) => {
  const name = `@naviprotocol/${dir}`
  return { dir, name, version, manifest: { name, version, dependencies } }
}
const names = (packages) => packages.map(({ dir }) => dir)
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })

describe('fetchPublishedVersions', () => {
  const read = (fetch) => fetchPublishedVersions('@naviprotocol/lending', { fetch, delayMs: 0 })

  it('returns the versions on npm', async () => {
    const fetch = vi.fn(async () => json({ versions: { '1.0.0': {}, '1.0.1': {} } }))
    expect(await read(fetch)).toEqual(new Set(['1.0.0', '1.0.1']))
    expect(fetch.mock.calls[0][0]).toBe('https://registry.npmjs.org/@naviprotocol%2flending')
  })

  it('recovers from a passing failure', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(json({ versions: { '1.0.0': {} } }))
    expect(await read(fetch)).toEqual(new Set(['1.0.0']))
  })

  it.each([
    ['timeout', async () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
    ['HTTP 500', async () => json({}, 500)],
    ['HTTP 429', async () => json({}, 429)],
    ['body that is not JSON', async () => new Response('<html>')],
    ['empty object', async () => json({})],
    ['no versions', async () => json({ versions: {} })]
  ])('throws instead of reporting "nothing published" on %s', async (_, respond) => {
    const fetch = vi.fn(respond)
    await expect(read(fetch)).rejects.toThrow('Could not read @naviprotocol/lending from npm')
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it('returns nothing for a package that does not exist', async () => {
    const fetch = vi.fn(async () => json({ error: 'Not found' }, 404))
    expect(await read(fetch)).toEqual(new Set())
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('pendingPackages', () => {
  const bridge = pkg('astros-bridge-sdk', '2.3.0')
  const published = new Map([[bridge.name, new Set(['2.2.0', '2.3.0'])]])
  const pending = (previous) =>
    pendingPackages([bridge], published, new Map([[bridge.name, previous]]))

  it('includes a package whose changeset leads to a version npm already has', () => {
    expect(pending('2.2.0')).toEqual(new Set([bridge.name]))
  })

  it('leaves out a published package without a changeset', () => {
    expect(pending('2.3.0')).toEqual(new Set())
  })

  it('includes a version npm does not have, and a package npm does not know', () => {
    const bumped = pkg('lending', '2.3.0')
    const created = pkg('new-sdk', '0.1.0')
    const packages = [bumped, created]
    const versions = new Map(packages.map(({ name, version }) => [name, version]))
    const onNpm = new Map([
      [bumped.name, new Set(['2.2.2'])],
      [created.name, new Set()]
    ])
    expect(pendingPackages(packages, onNpm, versions)).toEqual(new Set([bumped.name, created.name]))
  })
})

describe('pinInternalDependencies', () => {
  it('pins only the packages published together', () => {
    const manifest = {
      dependencies: {
        '@naviprotocol/lending': 'workspace:^',
        '@naviprotocol/vault': 'workspace:^',
        axios: '^1.0.0'
      },
      peerDependencies: { '@naviprotocol/lending': 'workspace:~' }
    }
    pinInternalDependencies(manifest, new Set(['@naviprotocol/lending', 'axios']))
    expect(manifest).toEqual({
      dependencies: {
        '@naviprotocol/lending': 'workspace:*',
        '@naviprotocol/vault': 'workspace:^',
        axios: '^1.0.0'
      },
      peerDependencies: { '@naviprotocol/lending': 'workspace:*' }
    })
  })
})

describe('selectPackages', () => {
  const lending = pkg('lending', '2.3.0')
  const aggregator = pkg('astros-aggregator-sdk', '2.0.12')
  const multiply = pkg('multiply', '0.3.2', {
    '@naviprotocol/lending': 'workspace:*',
    '@naviprotocol/astros-aggregator-sdk': 'workspace:*'
  })
  const all = [aggregator, lending, multiply]
  const pending = new Set([lending.name])

  it('defaults to the pending packages', () => {
    expect(names(selectPackages(all, pending))).toEqual(['lending'])
  })

  it('adds pending internal dependencies of the requested package, and only those', () => {
    expect(names(selectPackages(all, pending, ['multiply']))).toEqual(['lending', 'multiply'])
  })

  it('accepts full names and "all"', () => {
    expect(names(selectPackages(all, pending, [aggregator.name]))).toEqual([aggregator.dir])
    expect(selectPackages(all, pending, ['all'])).toEqual(all)
  })

  it('rejects unknown packages', () => {
    expect(() => selectPackages(all, pending, ['landing'])).toThrow('Unknown package "landing"')
  })
})

describe('previewVersion', () => {
  const at = { commit: '9066d28', now: new Date('2026-12-10T03:39:21.497Z') }

  it('keeps a version that is not on npm yet', () => {
    expect(previewVersion('2.0.12', new Set(['2.0.11']), at)).toBe(
      '2.0.12-preview.20261210033921.9066d28'
    )
  })

  it('moves to the next free patch when the version is on npm', () => {
    expect(previewVersion('2.0.12', new Set(['2.0.12', '2.0.13']), at)).toMatch(/^2\.0\.14-preview/)
  })

  it('replaces a hand-set prerelease', () => {
    expect(previewVersion('0.4.0-preview.20261209.1', new Set(['0.3.2']), at)).toBe(
      '0.4.0-preview.20261210033921.9066d28'
    )
  })

  it('stays valid SemVer when the commit id is all digits with a leading zero', () => {
    expect(previewVersion('1.0.0', new Set(), { ...at, commit: '0123456' })).toMatch(/\.g0123456$/)
  })
})

describe('assertPublishable', () => {
  const trustedPackages = [pkg('lending', '2.3.0')]
  const check = (channel, version, extra = {}) =>
    assertPublishable(
      { name: '@naviprotocol/lending', version, ...extra },
      { channel, trustedPackages }
    )

  it('accepts the version of each channel', () => {
    expect(() => check('release', '2.3.0')).not.toThrow()
    expect(() => check('preview', '2.3.1-preview.20261210033921.9066d28')).not.toThrow()
  })

  it.each([
    ['a stable version from a preview', 'preview', '2.3.1'],
    ['another prerelease from a preview', 'preview', '2.3.1-beta.0'],
    ['a prerelease from a release', 'release', '2.3.0-preview.20261210033921.9066d28'],
    ['a version that differs from package.json', 'release', '9.9.9']
  ])('rejects %s', (_, channel, version) => {
    expect(() => check(channel, version)).toThrow()
  })

  it('rejects packages this repository does not own', () => {
    expect(() => check('release', '2.3.0', { name: '@naviprotocol/docs' })).toThrow('not a public')
  })

  it.each([
    ['tag', { tag: 'latest' }],
    ['publishConfig.tag', { publishConfig: { access: 'public', tag: 'latest' } }],
    ['publishConfig.registry', { publishConfig: { registry: 'https://example.com/' } }]
  ])('rejects a manifest that overrides publish settings through %s', (_, extra) => {
    const version = '2.3.1-preview.20261210033921.9066d28'
    expect(() => check('preview', version, extra)).toThrow('overrides publish settings')
  })

  it('accepts the publishConfig our packages use', () => {
    expect(() => check('release', '2.3.0', { publishConfig: { access: 'public' } })).not.toThrow()
  })

  it('rejects an unresolved workspace range', () => {
    const dependencies = { '@naviprotocol/vault': 'workspace:*' }
    expect(() => check('release', '2.3.0', { dependencies })).toThrow('workspace:*')
  })
})

describe('sortByDependencies', () => {
  it('puts dependencies first', () => {
    const items = [
      pkg('multiply', '1.0.0', { '@naviprotocol/lending': '1.0.0', axios: '1.0.0' }),
      pkg('lending', '1.0.0')
    ]
    expect(names(sortByDependencies(items))).toEqual(['lending', 'multiply'])
  })

  it('reports a cycle', () => {
    const items = [
      pkg('a', '1.0.0', { '@naviprotocol/b': '1.0.0' }),
      pkg('b', '1.0.0', { '@naviprotocol/a': '1.0.0' })
    ]
    expect(() => sortByDependencies(items)).toThrow('Circular dependency')
  })
})
