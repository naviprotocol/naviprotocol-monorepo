// E2E for the SDK change: the wallet query returns Multiply Cap rewards, and claiming them the way
// the lending front end does (one PTB, one claimLendingRewardsPTB per market) pays the wallet.
// Simulation only: nothing is signed or broadcast.
import { writeFileSync } from 'node:fs'
import { Transaction } from '@mysten/sui/transactions'
import { getUserAvailableLendingRewards, getUserMultiplyCaps, claimLendingRewardsPTB, MARKETS } from '../../src/index'
import { suiClient } from '../../src/utils'

const WALLET = process.argv[2]
const OUT = process.argv[3]
const fail = (msg: string) => { console.error('FAIL', msg); process.exitCode = 1 }

const multiplyCaps = await getUserMultiplyCaps(WALLET)
const caps = multiplyCaps.map((c) => c.accountCap)
const accountOwner = new Map(multiplyCaps.map((c) => [c.accountCap, c.accountOwner]))
const rewards = await getUserAvailableLendingRewards(WALLET, { markets: Object.values(MARKETS) as any })
const capRewards = rewards.filter((r) => r.accountCap && caps.includes(r.accountCap))
console.log(`Multiply Caps: ${caps.length}; reward rows: ${rewards.length}, of which on Multiply Caps: ${capRewards.length}`)
for (const r of capRewards) if (r.owner !== WALLET || r.address !== accountOwner.get(r.accountCap!)) fail(`bad owner/address on ${r.accountCap}`)
if (!capRewards.length) fail('no Multiply Cap rewards returned')

async function simulate(mode: 'standard' | 'customCoinReceive') {
  const tx = new Transaction()
  tx.setSender(WALLET)
  for (const [market, group] of Map.groupBy(rewards, (r) => r.market)) {
    await claimLendingRewardsPTB(tx, group, mode === 'standard' ? { market } : { market, customCoinReceive: { type: 'transfer', transfer: WALLET } })
  }
  const data = tx.getData()
  const capArgs = data.commands
    .filter((c: any) => c.MoveCall?.function === 'claim_reward_with_account_cap')
    .map((c: any) => data.inputs[c.MoveCall.arguments.at(-1).Input]?.UnresolvedObject?.objectId)
  const sim: any = await (suiClient as any).core.simulateTransaction({ transaction: tx, include: { effects: true, balanceChanges: true } })
  const t = sim.Transaction ?? sim.FailedTransaction ?? sim
  const changes = (t.balanceChanges ?? []).map((b: any) => ({ owner: b.address, coinType: b.coinType, amount: b.amount }))
  const result = { mode, ok: !!t.effects?.status?.success, error: t.effects?.status?.error ?? null, capArgs, changes }
  console.log(mode, 'ok=' + result.ok, 'Cap claims=' + capArgs.length, changes.map((c: any) => `${c.coinType.split('::').pop()}:${c.amount}`).join(' '))
  if (!result.ok) fail(`${mode} simulation failed: ${result.error}`)
  for (const cap of new Set(capRewards.map((r) => r.accountCap))) if (!capArgs.includes(cap)) fail(`${mode}: Cap ${cap} not claimed`)
  if (changes.some((c: any) => c.owner !== WALLET)) fail(`${mode}: a balance change is not on the wallet`)
  return result
}

const simulations = [await simulate('standard'), await simulate('customCoinReceive')]
writeFileSync(OUT, JSON.stringify({ wallet: WALLET, at: new Date().toISOString(), caps, rewards, simulations }, null, 2))
console.log(process.exitCode ? 'E2E FAILED' : 'E2E PASSED', '->', OUT)
