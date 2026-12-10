/**
 * Contract addresses delivered with the route (`quote.contracts`).
 *
 * When a protocol upgrades its package, the router API can tell the SDK which package to call,
 * so an address-only upgrade no longer needs an SDK release. The SDK only accepts a delivered
 * package when all of these hold, per DEX; otherwise it silently uses the built-in address:
 *   1. the DEX is in OVERRIDABLE below (which config key it replaces, which lineages are official);
 *   2. the address is a well-formed 32-byte id;
 *   3. `api` equals the call interface this SDK knows how to build (a signature change bumps it);
 *   4. it is the built-in address (no lookup), or its on-chain original id is one of the official
 *      lineages. Only the holder of a protocol's UpgradeCap can publish a package with that
 *      original id, so a tampered response cannot point the swap at someone else's code.
 * Lookups only happen while the router is ahead of this SDK (address != built-in), are cached per
 * address, time out after LOOKUP_TIMEOUT_MS and fall back on any error.
 */
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { AggregatorConfig } from './config'

export type RouteContract = { package: string; api: number }
export type RouteContracts = { v: number; items: Record<string, RouteContract> }
type ConfigKey = keyof typeof AggregatorConfig

/**
 * Per DEX: the config key whose package is the move-call target, the interface version this SDK
 * builds, and the official original ids (verified on mainnet 2026-11-26 for every package this
 * SDK has ever shipped; Magma republished fresh packages, so only the current lineage is listed).
 */
export const OVERRIDABLE: Record<string, { key: ConfigKey; api: number; origins: string[] }> = {
  cetus: {
    key: 'cetusPackageId',
    api: 1,
    origins: ['0x996c4d9480708fb8b92aa7acf819fb0497b5ec8e65ba06601cae2fb6db3312c3']
  },
  turbos: {
    key: 'turbosPackageId',
    api: 1,
    origins: ['0x91bfbc386a41afcfd9b2533058d7e915a1d3829089cc268ff4333d54d6339ca1']
  },
  kriyaV2: {
    key: 'kriyaV2PackageId',
    api: 1,
    origins: ['0xa0eba10b173538c8fecca1dff298e488402cc9ff374f8a12ca7758eebe830b66']
  },
  kriyaV3: {
    key: 'kriyaV3PackageId',
    api: 1,
    origins: ['0xf6c05e2d9301e6e91dc6ab6c3ca918f7d55896e1f1edd64adc0e615cde27ebf1']
  },
  aftermath: {
    key: 'aftermathPackageId',
    api: 1,
    origins: ['0xefe170ec0be4d762196bedecd7a065816576198a6527c99282a2551aaa7da38c']
  },
  deepbook: {
    key: 'deepbookLinkagePackageId',
    api: 1,
    origins: ['0x2c8d603bc51326b8c13cef9dd07031a408a48dddb541963357661df5d3204809']
  },
  bluefin: {
    key: 'bluefinPackageId',
    api: 1,
    origins: ['0x3492c874c1e3b3e2984e8c41b589e642d4d0a5d6459e5a9cfc2d52fd7c89c267']
  },
  vSui: {
    key: 'vSuiPackageId',
    api: 1,
    origins: ['0x549e8b69270defbfafd4f94e17ec44cdbdd99820b33bda2278dea3b9a32d3f55']
  },
  haSui: {
    key: 'haSuiPackageId',
    api: 1,
    origins: ['0xbde4ba4c2e274a60ce15c1cfff9e5c42e41654ac8b6d906a57efa4bd3c29f47d']
  },
  magma: {
    key: 'magmaIntegratePublishedAt',
    api: 1,
    origins: ['0xcd23d8f0a6e8b67d25499a722a4c989c6d01b97dee10f8c354bfbd42a6b3ebd9']
  },
  magmaAlmm: {
    key: 'magmaAlmmPublishedAt',
    api: 1,
    origins: ['0x532bf64e6f0bf702353387d53a28a3239249f47c39d58954f2c0a1f9f4436c20']
  },
  momentum: {
    key: 'momentumPackageId',
    api: 1,
    origins: ['0x70285592c97965e811e0c6f98dccc3a9c2b4ad854b3594faab9597ada267b860']
  },
  flowx: {
    key: 'flowxPackageId',
    api: 1,
    origins: ['0x25929e7f29e0a30eb4e692952ba1b5b65a3a4d65ab5f2a32e1ba3edcb587f26d']
  },
  cetusDlmm: {
    key: 'cetusDlmmPublishedAt',
    api: 1,
    origins: ['0x5664f9d3fd82c84023870cfbda8ea84e14c8dd56ce557ad2116e0668581a682b']
  },
  alphafi: {
    key: 'alphafiPackageId',
    api: 1,
    origins: ['0xc35ee7fee75782806890cf8ed8536b52b4ba0ace0fb46b944f1155cc5945baa3']
  },
  springSui: {
    key: 'springSuiPackageId',
    api: 1,
    origins: ['0xb0575765166030556a6eafd3b1b970eba8183ff748860680245b9edd41c716e7']
  },
  haWal: {
    key: 'haWalPackageId',
    api: 1,
    origins: ['0x8b4d553839b219c3fd47608a0cc3d5fcc572cb25d41b7df3833208586a8d2470']
  },
  afSui: {
    key: 'afSuiPackageId',
    api: 1,
    origins: ['0x7f6ce7ade63857c4fd16ef7783fed2dfc4d7fb7e40615abdb653030b76aef0c6']
  },
  flowxAmm: {
    key: 'flowxAmmPackageId',
    api: 1,
    origins: ['0xba153169476e8c3114962261d1edc70de5ad9781b83cc617ecc8c1923191cae0']
  }
}

const PACKAGE_RE = /^0x[0-9a-f]{64}$/
const LOOKUP_TIMEOUT_MS = 5_000
const DEFAULT_GRPC_URL = 'https://fullnode.mainnet.sui.io:443'

/** Resolves a package id to its original id; injectable for tests and for callers with their own node */
export type OriginLookup = (packageId: string) => Promise<string>

let defaultLookup: OriginLookup | undefined
function getDefaultLookup(): OriginLookup {
  if (!defaultLookup) {
    const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: DEFAULT_GRPC_URL })
    defaultLookup = async (packageId) => {
      const { response } = await client.movePackageService.getPackage({ packageId })
      const originalId = response.package?.originalId
      if (!originalId) throw new Error(`no package ${packageId}`)
      return originalId
    }
  }
  return defaultLookup
}

/**
 * Use your own node (or a test double) for lineage lookups. Pass undefined to restore the public
 * mainnet fullnode. Only called while the router delivers a package that differs from the built-in one.
 */
export function setRouteContractLookup(lookup?: OriginLookup) {
  defaultLookup = lookup
  originCache.clear()
}

/** Verified lineage per package id; failures are not cached so the next swap retries */
const originCache = new Map<string, Promise<string>>()

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms)
    p.then(
      (v) => {
        clearTimeout(timer)
        resolve(v)
      },
      (e) => {
        clearTimeout(timer)
        reject(e)
      }
    )
  })
}

async function originOf(packageId: string, lookup: OriginLookup): Promise<string | null> {
  let p = originCache.get(packageId)
  if (!p) {
    // Called inside the promise chain, so a lookup that throws synchronously or resolves to
    // something other than an id falls back like a rejected one.
    const looked = Promise.resolve()
      .then(() => lookup(packageId))
      .then((origin) => {
        if (typeof origin !== 'string') throw new Error('lookup returned no package id')
        return origin
      })
    p = withTimeout(looked, LOOKUP_TIMEOUT_MS)
    originCache.set(packageId, p)
    p.catch(() => originCache.delete(packageId))
  }
  try {
    return await p
  } catch {
    return null
  }
}

export type ContractDecision = {
  dex: string
  used: 'delivered' | 'builtin'
  package: string
  reason?: string
}

/**
 * Decides, per DEX in the quote's routes, which package to call. Returns the config overrides to
 * apply while building that DEX's hops, plus one decision per DEX for logging/debugging.
 */
export async function resolveRouteContracts(
  quote: { routes?: { path?: { provider?: string }[] }[]; contracts?: unknown },
  options?: { lookup?: OriginLookup }
): Promise<{
  overrides: Map<string, Partial<typeof AggregatorConfig>>
  decisions: ContractDecision[]
}> {
  const overrides = new Map<string, Partial<typeof AggregatorConfig>>()
  const decisions: ContractDecision[] = []
  // Only envelope v1 is understood; any other (or missing) version means built-in addresses.
  const contracts = quote.contracts as RouteContracts | undefined
  if (!contracts || typeof contracts !== 'object' || contracts.v !== 1)
    return { overrides, decisions }
  const items = contracts.items
  if (!items || typeof items !== 'object') return { overrides, decisions }
  const dexes = new Set<string>()
  for (const r of quote.routes ?? [])
    for (const h of r.path ?? []) if (h.provider) dexes.add(h.provider)
  const lookup = options?.lookup ?? getDefaultLookup()
  await Promise.all(
    [...dexes].map(async (dex) => {
      const rule = OVERRIDABLE[dex]
      const item = items[dex]
      if (!rule || !item) return
      const builtin = String(AggregatorConfig[rule.key])
      const fallback = (reason: string) =>
        decisions.push({ dex, used: 'builtin', package: builtin, reason })
      const pkg = typeof item.package === 'string' ? item.package.toLowerCase() : ''
      if (!PACKAGE_RE.test(pkg)) return fallback('malformed_package')
      if (item.api !== rule.api) return fallback(`unsupported_api_${item.api}`)
      if (pkg === builtin) return decisions.push({ dex, used: 'delivered', package: pkg })
      const origin = await originOf(pkg, lookup)
      if (origin === null) return fallback('lookup_failed')
      if (!rule.origins.includes(origin.toLowerCase())) return fallback('foreign_lineage')
      overrides.set(dex, { [rule.key]: pkg } as Partial<typeof AggregatorConfig>)
      decisions.push({ dex, used: 'delivered', package: pkg })
    })
  )
  return { overrides, decisions }
}

/**
 * Wraps a Dex `make*PTB` builder so the DEX's override is applied only while the builder runs.
 * The builders contain no `await`, so their whole body (including every moveCall target) runs
 * synchronously inside the call; the config is restored before control returns to the caller,
 * so two transactions built concurrently never see each other's override.
 */
export function scopedBuilder<A extends unknown[], R>(
  overrides: Map<string, Partial<typeof AggregatorConfig>>,
  dex: string,
  build: (...args: A) => R
): (...args: A) => R {
  return (...args: A) => {
    const override = overrides.get(dex)
    if (!override) return build(...args)
    const saved: Partial<typeof AggregatorConfig> = {}
    for (const k of Object.keys(override) as ConfigKey[]) (saved as any)[k] = AggregatorConfig[k]
    Object.assign(AggregatorConfig, override)
    try {
      return build(...args)
    } finally {
      Object.assign(AggregatorConfig, saved)
    }
  }
}
