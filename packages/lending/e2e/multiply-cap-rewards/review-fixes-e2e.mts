// E2E for the PR #136 review fixes, against mainnet. Read-only and simulation; nothing is signed.
//
//   npx tsx e2e/multiply-cap-rewards/review-fixes-e2e.mts <wallet> e2e/multiply-cap-rewards/caps-evidence.json <out.json>
//
// 1. Cache: the Cap lists are read again once 5 minutes have passed (the clock is moved forward;
//    every chain read is real).
// 2. A Cap the wallet registered but no longer holds, and a Cap registered under two strategies.
//    The chain Registry has neither for this wallet, so the Registry read result is extended with
//    (a) a real Cap held by another wallet and (b) one of the wallet's own Caps under a second key.
//    Cap objects, rewards and claims are all read and simulated on chain.
import { readFileSync, writeFileSync } from 'node:fs'
import { bcs } from '@mysten/sui/bcs'
import { Transaction } from '@mysten/sui/transactions'
import {
  claimLendingRewardsPTB,
  getUserAvailableLendingRewards,
  getUserMultiplyCaps,
  MARKETS
} from '../../src/index'
import { suiClient } from '../../src/utils'

const WALLET = process.argv[2]
const entries: { wallet: string; key: string; cap: string }[] = JSON.parse(readFileSync(process.argv[3], 'utf8'))
const OUT = process.argv[4]
const markets = Object.values(MARKETS) as any[]
const report: Record<string, any> = { wallet: WALLET, at: new Date().toISOString() }
const fail = (msg: string) => {
  console.error('FAIL', msg)
  process.exitCode = 1
}
const isRegistryRead = (transaction: any) =>
  transaction instanceof Transaction &&
  transaction.getData().commands.some((c: any) => c.MoveCall?.function === 'find_user_mul_account_caps')
const isEModeRead = (transaction: any) =>
  transaction instanceof Transaction &&
  transaction.getData().commands.some((c: any) => c.MoveCall?.function === 'find_user_emode_account_caps')

// A client that counts Registry reads and can append rows to the wallet's Registry result.
function wrapClient(extra: { capId: string; id: number; version: number }[]) {
  const counts = { multiply: 0, emode: 0 }
  const core = new Proxy((suiClient as any).core, {
    get(target, prop) {
      if (prop !== 'simulateTransaction') {
        const value = target[prop]
        return typeof value === 'function' ? value.bind(target) : value
      }
      return async (args: any) => {
        if (isEModeRead(args.transaction)) counts.emode++
        if (!isRegistryRead(args.transaction)) return target.simulateTransaction(args)
        counts.multiply++
        const result = await target.simulateTransaction(args)
        if (!extra.length) return result
        const rv = result.commandResults[0].returnValues
        const ids = bcs.vector(bcs.u64()).parse(Uint8Array.from(rv[0].bcs))
        const versions = bcs.vector(bcs.u64()).parse(Uint8Array.from(rv[1].bcs))
        const caps = bcs.vector(bcs.Address).parse(Uint8Array.from(rv[2].bcs))
        for (const e of extra) {
          ids.push(String(e.id))
          versions.push(String(e.version))
          caps.push(e.capId)
        }
        rv[0].bcs = bcs.vector(bcs.u64()).serialize(ids).toBytes()
        rv[1].bcs = bcs.vector(bcs.u64()).serialize(versions).toBytes()
        rv[2].bcs = bcs.vector(bcs.Address).serialize(caps).toBytes()
        return result
      }
    }
  })
  const client = new Proxy(suiClient as any, { get: (target, prop) => (prop === 'core' ? core : target[prop]) })
  return { client, counts }
}

async function simulateClaim(rewards: any[]) {
  const tx = new Transaction()
  tx.setSender(WALLET)
  for (const [market, group] of Map.groupBy(rewards, (r: any) => r.market)) {
    await claimLendingRewardsPTB(tx, group as any, { market })
  }
  const data = tx.getData()
  const capArgs = data.commands
    .filter((c: any) => c.MoveCall?.function === 'claim_reward_with_account_cap')
    .map((c: any) => data.inputs[c.MoveCall.arguments.at(-1).Input]?.UnresolvedObject?.objectId)
  try {
    const sim: any = await (suiClient as any).core.simulateTransaction({ transaction: tx, include: { effects: true, balanceChanges: true } })
    const t = sim.Transaction ?? sim.FailedTransaction ?? sim
    return { ok: !!t.effects?.status?.success, error: t.effects?.status?.error?.message ?? null, capArgs }
  } catch (e: any) {
    // The node rejects the whole transaction before execution, e.g. for an object the sender does not own.
    return { ok: false, error: decodeURIComponent(String(e?.message ?? e)).slice(0, 300), capArgs }
  }
}

// ---------- 1. Cache ----------
{
  const { client, counts } = wrapClient([])
  const realNow = Date.now
  let offset = 0
  Date.now = () => realNow() + offset
  const query = () => getUserAvailableLendingRewards(WALLET, { client, markets: [MARKETS.main] as any })
  await query()
  const afterFirst = { ...counts }
  offset = 4 * 60 * 1000
  await query()
  const afterFourMinutes = { ...counts }
  offset = 5 * 60 * 1000 + 1000
  await query()
  const afterFiveMinutes = { ...counts }
  Date.now = realNow
  report.cache = { afterFirst, afterFourMinutes, afterFiveMinutes }
  console.log('cache: Registry reads (Multiply/E-Mode) first', JSON.stringify(afterFirst), '+4min', JSON.stringify(afterFourMinutes), '+5min1s', JSON.stringify(afterFiveMinutes))
  if (afterFirst.multiply !== 1 || afterFirst.emode !== 1) fail('first query should read each Cap list once')
  if (afterFourMinutes.multiply !== 1 || afterFourMinutes.emode !== 1) fail('within 5 minutes the Cap lists should come from cache')
  if (afterFiveMinutes.multiply !== 2 || afterFiveMinutes.emode !== 2) fail('after 5 minutes the Cap lists should be read again')
}

// ---------- 2. Foreign and duplicate Caps ----------
{
  const own = await getUserMultiplyCaps(WALLET, { disableCache: true } as any)
  // A foreign Cap with rewards, so leaving it out is visible.
  let foreign: (typeof entries)[number] | undefined
  let foreignRewards: any[] = []
  for (const e of entries.filter((e) => e.wallet !== WALLET)) {
    foreignRewards = await getUserAvailableLendingRewards(e.cap, { markets: [MARKETS.main] as any })
    if (foreignRewards.length) {
      foreign = e
      break
    }
  }
  if (!foreign) throw new Error('No foreign Cap with rewards found')
  const duplicate = own.find((c) => c.market === 'main')!
  const { client } = wrapClient([
    { capId: foreign.cap, id: 4, version: 2 },
    { capId: duplicate.accountCap, id: 7, version: 9 }
  ])

  const caps = await getUserMultiplyCaps(WALLET, { client, disableCache: true } as any)
  const rewards = await getUserAvailableLendingRewards(WALLET, { client, markets, disableCache: true } as any)
  const baseline = await getUserAvailableLendingRewards(WALLET, { markets, disableCache: true } as any)
  const claim = await simulateClaim(rewards)

  // What the reviewed version did: list the foreign Cap's rewards under this wallet and claim them.
  const withForeign = [...baseline, ...foreignRewards.map((r) => ({ ...r, owner: WALLET, accountCap: foreign!.cap }))]
  const claimWithForeign = await simulateClaim(withForeign)

  const capList = caps.map((c) => c.accountCap)
  const rowKey = (r: any) => `${r.market}|${r.address}|${r.assetCoinType}|${r.rewardCoinType}|${r.ruleIds.join(',')}`
  const duplicateRows = rewards.length - new Set(rewards.map(rowKey)).size
  report.foreignAndDuplicate = {
    foreignCap: foreign.cap,
    foreignHolder: foreign.wallet,
    foreignRewardRows: foreignRewards.length,
    duplicateCap: duplicate.accountCap,
    registryRows: own.length + 2,
    capsReturned: capList,
    rewardRows: rewards.length,
    baselineRewardRows: baseline.length,
    duplicateRows,
    claim,
    claimWithForeign
  }
  console.log(`registry rows ${own.length + 2} -> Caps returned ${capList.length} (own ${own.length})`)
  console.log(`foreign Cap ${foreign.cap.slice(0, 12)} (held by ${foreign.wallet.slice(0, 10)}, ${foreignRewards.length} reward rows): in list=${capList.includes(foreign.cap)}`)
  console.log(`duplicate Cap ${duplicate.accountCap.slice(0, 12)}: listed ${capList.filter((c) => c === duplicate.accountCap).length}x, duplicate reward rows ${duplicateRows}`)
  console.log(`reward rows ${rewards.length} (unmodified Registry: ${baseline.length})`)
  console.log(`claim: ok=${claim.ok} Cap claims=${claim.capArgs.length} foreign Cap referenced=${claim.capArgs.includes(foreign.cap)}`)
  console.log(`reviewed version, foreign Cap included: ok=${claimWithForeign.ok} ${claimWithForeign.error ?? ''}`.slice(0, 220))

  if (capList.includes(foreign.cap)) fail('foreign Cap is listed')
  if (capList.filter((c) => c === duplicate.accountCap).length !== 1) fail('duplicate Cap is not listed exactly once')
  if (capList.length !== own.length) fail('Cap list differs from the unmodified Registry')
  if (duplicateRows) fail('duplicate reward rows')
  if (rewards.length !== baseline.length) fail('reward rows differ from the unmodified Registry')
  if (!claim.ok) fail(`claim failed: ${claim.error}`)
  if (claim.capArgs.includes(foreign.cap)) fail('claim references the foreign Cap')
  if (claimWithForeign.ok) fail('expected the reviewed behaviour (foreign Cap in the claim) to fail')
}

writeFileSync(OUT, JSON.stringify(report, null, 2))
console.log(process.exitCode ? 'E2E FAILED' : 'E2E PASSED', '->', OUT)
