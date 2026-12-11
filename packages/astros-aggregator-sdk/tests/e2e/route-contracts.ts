/**
 * Contract addresses delivered with the route — SDK E2E (failure list:
 * dex-aggregator-backend docs/engine/route-contract-addresses-failure-modes.md, K1–K12).
 *
 * Takes a real Cetus-only quote from the production router, injects `contracts` locally, builds the
 * transaction with this SDK and simulates it on mainnet (read-only, nothing is signed or executed).
 *
 *   K0  no `contracts`                                    → built-in v18 (SDK 2.0.11), succeeds
 *   U   SDK lags: built-in set back to v16 (aborts on chain today)
 *         without `contracts`                             → aborts (proves the scenario is real)
 *         with `contracts` = v18                          → calls v18, succeeds
 *   K1  delivered package from another lineage (DeepBook) → built-in, succeeds
 *   K3  unsupported `api`                                 → built-in, succeeds
 *   K4  lineage lookup fails / hangs past the timeout     → built-in, succeeds
 *       lookup throws synchronously (not a rejected promise) → built-in, the build does not throw
 *       lookup resolves to something that is not an id → built-in, the build does not throw
 *   K5  every Cetus hop in the quote uses the same package
 *   K7  two transactions built concurrently with different overrides keep their own targets,
 *       and the Dex builders contain no `await` (the scoped override relies on that)
 *   K9  malformed address                                 → built-in
 *   K14 envelope version other than 1 (v: 2, v missing, v: '1') → every DEX uses its built-in
 *       package: a future schema is never read with v1 rules (Codex review on #134)
 *   L   every built-in package's on-chain original id is in OVERRIDABLE.origins (catches an SDK
 *       release that moves a DEX to a new lineage without updating the table)
 *
 * Usage: npx tsx tests/e2e/route-contracts.ts   Report: tests/e2e/reports/route-contracts-<time>.json; exit 1 on failure.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { Transaction } from '@mysten/sui/transactions'
import { buildSwapWithoutServiceFee } from '../../src/libs/Aggregator/buildSwapWithoutServiceFee'
import { AggregatorConfig, updateConfig } from '../../src/libs/Aggregator/config'
import { getQuoteInternal } from '../../src/libs/Aggregator/getQuote'
import { OVERRIDABLE, setRouteContractLookup } from '../../src/libs/Aggregator/routeContracts'
import { Dex } from '../../src/types'

const GRPC = process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io'
const client = new SuiGrpcClient({ baseUrl: GRPC, network: 'mainnet' })
const SENDER =
  process.env.SENDER || '0x60dd01bc037e2c1ea2aaf02187701f9f4453ba323338d2f2f521957065b0984d'
const RECEIVER = '0x000000000000000000000000000000000000000000000000000000000000beef'
const SUI = '0x2::sui::SUI'
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'
const CETUS_V18 = '0x664e941873ab88f2564ee7a4b1367d4bea554d0a6a6a7328142c02b5fc82fc78'
const CETUS_V16 = '0xae9c208cf58fd5ba36737c9ee5dcfa7f152d0fb5a5a99eebb7c881ebc2fe59e0'
const DEEPBOOK = '0x2c8d603bc51326b8c13cef9dd07031a408a48dddb541963357661df5d3204809'
const AMOUNT = 5n * 10n ** 9n

const checks: Record<string, { ok: boolean; value: unknown }> = {}
const check = (name: string, ok: boolean, value: unknown) => {
  checks[name] = { ok, value }
  console.log(`${ok ? 'ok ' : 'BAD'} ${name}: ${String(JSON.stringify(value)).slice(0, 300)}`)
}

/** Packages of every move call that goes into a Cetus integrate entry (`router::swap` etc.) */
function cetusTargets(tx: Transaction): string[] {
  const cetusModules = new Set(['router', 'pool_script', 'pool_script_v2'])
  return (tx.getData().commands as any[])
    .filter((c) => c.$kind === 'MoveCall' && cetusModules.has(c.MoveCall.module))
    .map((c) => c.MoveCall.package)
}

async function build(quote: any) {
  const tx = new Transaction()
  tx.setSender(SENDER)
  tx.setGasBudget(500_000_000n)
  const coinIn = tx.splitCoins(tx.gas, [tx.pure.u64(AMOUNT)])
  const out = await buildSwapWithoutServiceFee(SENDER, tx, coinIn as any, quote, 0, 0, false)
  tx.transferObjects([out as any], RECEIVER)
  return tx
}

async function simulate(tx: Transaction) {
  const r: any = await client.core.simulateTransaction({
    transaction: tx,
    include: { effects: true }
  } as any)
  const t = r.Transaction ?? r.FailedTransaction
  return {
    success: Boolean(t?.status?.success),
    error: t?.status?.success ? undefined : JSON.stringify(t?.status?.error).slice(0, 200)
  }
}

const withContracts = (quote: any, items: Record<string, unknown>) => ({
  ...quote,
  contracts: { v: 1, items }
})
const uniq = (xs: string[]) => [...new Set(xs)]

// ---- real quote (Cetus only) ----
const quote: any = await getQuoteInternal(SUI, USDC, AMOUNT.toString(), undefined, {
  dexList: [Dex.CETUS]
})
const hops = quote.routes.flatMap((r: any) => r.path)
console.log(
  `quote: ${quote.routes.length} routes, ${hops.length} hops, providers ${uniq(hops.map((h: any) => h.provider))}`
)
check(
  'quote is Cetus-only',
  hops.length > 0 && hops.every((h: any) => h.provider === 'cetus'),
  uniq(hops.map((h: any) => h.provider))
)

// K0
{
  const tx = await build(quote)
  const sim = await simulate(tx)
  check(
    'K0 no contracts → built-in v18, succeeds',
    sim.success && uniq(cetusTargets(tx)).join() === CETUS_V18,
    { targets: uniq(cetusTargets(tx)), ...sim }
  )
}

// U: SDK lags behind an address-only upgrade
updateConfig({ cetusPackageId: CETUS_V16 })
{
  const tx = await build(quote)
  const sim = await simulate(tx)
  check(
    'U  built-in v16 without contracts → aborts on chain (the scenario is real)',
    !sim.success && uniq(cetusTargets(tx)).join() === CETUS_V16,
    { targets: uniq(cetusTargets(tx)), ...sim }
  )
}
{
  const tx = await build(withContracts(quote, { cetus: { package: CETUS_V18, api: 1 } }))
  const sim = await simulate(tx)
  const targets = cetusTargets(tx)
  check(
    'U  built-in v16 + delivered v18 → calls v18, succeeds',
    sim.success && uniq(targets).join() === CETUS_V18,
    { targets: uniq(targets), ...sim }
  )
  check(
    'K5 every Cetus hop uses the delivered package',
    targets.length === hops.length && targets.every((t) => t === CETUS_V18),
    { calls: targets.length, hops: hops.length }
  )
  check(
    'U  global config restored after the build',
    AggregatorConfig.cetusPackageId === CETUS_V16,
    AggregatorConfig.cetusPackageId
  )
}
updateConfig({ cetusPackageId: CETUS_V18 })

// K1 / K3 / K9: rejected deliveries fall back to the built-in package
for (const [name, item] of [
  [
    'K1 foreign lineage (DeepBook package for Cetus) → built-in, succeeds',
    { package: DEEPBOOK, api: 1 }
  ],
  ['K3 unsupported api → built-in, succeeds', { package: CETUS_V16, api: 2 }],
  ['K9 malformed address → built-in, succeeds', { package: '0x1234', api: 1 }]
] as const) {
  const tx = await build(withContracts(quote, { cetus: item }))
  const sim = await simulate(tx)
  check(name, sim.success && uniq(cetusTargets(tx)).join() === CETUS_V18, {
    targets: uniq(cetusTargets(tx)),
    ...sim
  })
}

// K4: lookup fails / hangs
setRouteContractLookup(async () => {
  throw new Error('node unreachable')
})
{
  const tx = await build(withContracts(quote, { cetus: { package: CETUS_V16, api: 1 } }))
  const sim = await simulate(tx)
  check(
    'K4 lookup fails → built-in, succeeds',
    sim.success && uniq(cetusTargets(tx)).join() === CETUS_V18,
    { targets: uniq(cetusTargets(tx)), ...sim }
  )
}
setRouteContractLookup(() => new Promise<string>(() => undefined))
{
  const t0 = performance.now()
  const tx = await build(withContracts(quote, { cetus: { package: CETUS_V16, api: 1 } }))
  const ms = Math.round(performance.now() - t0)
  check(
    'K4 lookup hangs → built-in after the 5 s timeout',
    uniq(cetusTargets(tx)).join() === CETUS_V18 && ms >= 4_900 && ms < 15_000,
    { targets: uniq(cetusTargets(tx)), ms }
  )
}
setRouteContractLookup((() => {
  throw new Error('thrown before returning a promise')
}) as any)
{
  let tx: Transaction | undefined
  let error: string | undefined
  try {
    tx = await build(withContracts(quote, { cetus: { package: CETUS_V16, api: 1 } }))
  } catch (e) {
    error = String((e as Error).message)
  }
  check(
    'K4 lookup throws synchronously → built-in, build does not throw',
    !error && uniq(cetusTargets(tx!)).join() === CETUS_V18,
    { error, targets: tx ? uniq(cetusTargets(tx)) : [] }
  )
}
setRouteContractLookup((async () => 42) as any)
{
  let tx: Transaction | undefined
  let error: string | undefined
  try {
    tx = await build(withContracts(quote, { cetus: { package: CETUS_V16, api: 1 } }))
  } catch (e) {
    error = String((e as Error).message)
  }
  check(
    'K4 lookup resolves to a non-id → built-in, build does not throw',
    !error && uniq(cetusTargets(tx!)).join() === CETUS_V18,
    { error, targets: tx ? uniq(cetusTargets(tx)) : [] }
  )
}
setRouteContractLookup(undefined)

// K14: only envelope v1 is read
for (const [name, contracts] of [
  ['K14 envelope v: 2 → built-in', { v: 2, items: { cetus: { package: CETUS_V16, api: 1 } } }],
  ['K14 envelope without v → built-in', { items: { cetus: { package: CETUS_V16, api: 1 } } }],
  [
    "K14 envelope v: '1' (string) → built-in",
    { v: '1', items: { cetus: { package: CETUS_V16, api: 1 } } }
  ]
] as const) {
  const tx = await build({ ...quote, contracts })
  check(name, uniq(cetusTargets(tx)).join() === CETUS_V18, { targets: uniq(cetusTargets(tx)) })
}
// control: the same delivery under v: 1 is used (so K14 is not passing for another reason)
{
  const tx = await build(withContracts(quote, { cetus: { package: CETUS_V16, api: 1 } }))
  check(
    'K14 control: same delivery with v: 1 → delivered',
    uniq(cetusTargets(tx)).join() === CETUS_V16,
    {
      targets: uniq(cetusTargets(tx))
    }
  )
}

// K7: concurrent builds keep their own targets
{
  const [a, b, c] = await Promise.all([
    build(withContracts(quote, { cetus: { package: CETUS_V16, api: 1 } })),
    build(quote),
    build(withContracts(quote, { cetus: { package: CETUS_V16, api: 1 } }))
  ])
  check(
    'K7 concurrent builds: delivered v16 / none / delivered v16 keep their own targets',
    uniq(cetusTargets(a)).join() === CETUS_V16 &&
      uniq(cetusTargets(b)).join() === CETUS_V18 &&
      uniq(cetusTargets(c)).join() === CETUS_V16,
    { a: uniq(cetusTargets(a)), b: uniq(cetusTargets(b)), c: uniq(cetusTargets(c)) }
  )
  check(
    'K7 global config untouched after concurrent builds',
    AggregatorConfig.cetusPackageId === CETUS_V18,
    AggregatorConfig.cetusPackageId
  )
}
{
  const dir = new URL('../../src/libs/Aggregator/Dex/', import.meta.url)
  const offenders = readdirSync(dir).filter((f) =>
    /\bawait\b/.test(readFileSync(new URL(f, dir), 'utf8'))
  )
  check(
    'K7 Dex builders contain no `await` (scoped override relies on it)',
    offenders.length === 0,
    offenders
  )
}

{
  // L: the built-in package of every overridable DEX must belong to one of its listed lineages
  const lineage: Record<string, { pkg: string; origin: string | null; ok: boolean }> = {}
  for (const [dex, o] of Object.entries(OVERRIDABLE)) {
    const pkg = String(AggregatorConfig[o.key])
    let origin: string | null = null
    try {
      const { response } = await client.movePackageService.getPackage({ packageId: pkg })
      origin = response.package?.originalId ?? null
    } catch {
      origin = null
    }
    lineage[dex] = { pkg, origin, ok: origin !== null && o.origins.includes(origin) }
  }
  check(
    'L every built-in package is in its DEX lineage table',
    Object.values(lineage).every((x) => x.ok),
    Object.fromEntries(Object.entries(lineage).filter(([, x]) => !x.ok))
  )
}
mkdirSync(new URL('./reports/', import.meta.url), { recursive: true })
const file = new URL(
  `./reports/route-contracts-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  import.meta.url
)
writeFileSync(
  file,
  JSON.stringify({ quote: { routes: quote.routes.length, hops: hops.length }, checks }, null, 2)
)
const failed = Object.values(checks).filter((c) => !c.ok).length
console.log(
  `\n${Object.keys(checks).length - failed}/${Object.keys(checks).length} passed, report ${file.pathname}`
)
process.exit(failed ? 1 : 0)
