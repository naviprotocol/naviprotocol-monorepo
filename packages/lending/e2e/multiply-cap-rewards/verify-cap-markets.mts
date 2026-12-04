// Checks the assumption behind MULTIPLY_STRATEGY_MARKETS: every Cap in the Multiply Registry holds
// balances and rewards in its strategy's market only. Reads every Cap in every market, one market
// per request. Read-only.
//
//   npx tsx e2e/multiply-cap-rewards/verify-cap-markets.mts e2e/multiply-cap-rewards/caps-evidence.json <out.json>
import { readFileSync, writeFileSync } from 'node:fs'
import { getLendingState, getUserAvailableLendingRewards, MULTIPLY_STRATEGY_MARKETS, MARKETS } from '../../src/index'

const entries: { wallet: string; key: string; cap: string }[] = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const OUT = process.argv[3]
const markets = (Object.values(MARKETS) as any[]).map((m) => m.key)

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>) {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: n }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i]) } }))
  return out
}

const jobs = entries.flatMap((e) => markets.map((market) => ({ ...e, market })))
const results = await pool(jobs, 6, async (j) => {
  try {
    const [state, rewards] = await Promise.all([
      getLendingState(j.cap, { markets: [j.market] as any, cacheTime: 0 } as any),
      getUserAvailableLendingRewards(j.cap, { markets: [j.market] as any })
    ])
    const balances = state.filter((s) => s.supplyBalance !== '0' || s.borrowBalance !== '0').length
    return { ...j, ok: true, balances, rewards: rewards.length }
  } catch (e: any) {
    return { ...j, ok: false, error: String(e?.message ?? e).slice(0, 200), balances: 0, rewards: 0 }
  }
})

let failed = 0
const perCap = entries.map((e) => {
  const strategyId = Number(BigInt(e.key) / 100000n)
  const expected = MULTIPLY_STRATEGY_MARKETS[strategyId]
  const rows = results.filter((r) => r.cap === e.cap)
  const used = rows.filter((r) => r.balances || r.rewards).map((r) => r.market)
  const errors = rows.filter((r) => !r.ok).map((r) => `${r.market}: ${r.error}`)
  const ok = !errors.length && used.every((m) => m === expected)
  if (!ok) failed++
  console.log(ok ? 'PASS' : 'FAIL', e.key.padStart(6), e.cap.slice(0, 12), 'expected=' + expected, 'markets used=' + (used.join(',') || '-'), errors.length ? 'errors=' + errors.join(' | ') : '')
  return { ...e, strategyId, expected, used, errors, ok }
})
console.log(`${entries.length} Caps, ${jobs.length} reads, ${failed} failed`)
writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), markets, perCap, results }, null, 2))
if (failed) process.exitCode = 1
