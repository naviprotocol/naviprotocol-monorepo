import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'

const script = resolve(import.meta.dirname, '../../scripts/release/publish.mjs')

it('checks the manifest npm would read when a tarball holds two of them', () => {
  const source = mkdtempSync(join(tmpdir(), 'publish-test-'))
  const manifests = {
    package: { version: '2.3.1-preview.20261210033921.9066d28' },
    // npm drops the top directory, so this one replaces the harmless one above.
    zzz: { version: '9.9.9', tag: 'latest' }
  }
  for (const [dir, manifest] of Object.entries(manifests)) {
    mkdirSync(join(source, dir))
    const content = JSON.stringify({ name: '@naviprotocol/lending', ...manifest })
    writeFileSync(join(source, dir, 'package.json'), content)
  }
  const dir = mkdtempSync(join(tmpdir(), 'publish-test-'))
  execFileSync('tar', ['-czf', join(dir, 'x.tgz'), '-C', source, 'package', 'zzz'])

  // --dry-run only matters if the check is broken: it has to fail before npm is involved.
  const args = [script, '--channel', 'preview', '--dir', dir, '--dry-run']
  const { status, stderr } = spawnSync('node', args, { encoding: 'utf8' })
  expect(stderr).toContain('@naviprotocol/lending@9.9.9 is not a valid version')
  expect(status).toBe(1)
})
