/**
 * Live dry-runs against NAVI vaults whose default market is the idle reserve (`0x0`).
 *
 * The idle vaults are discovered from chain state at run time (on 2026-12-11 the two USDC
 * vaults), so the cases follow whatever the curator has set. Nothing is signed or submitted.
 *
 * - deposit: builds and dry-runs; the deposit must land in the idle reserve
 *   (`DepositEvent.pool_address == 0x0`).
 * - withdraw: when the idle balance cannot pay the amount, `withdrawPTB` must fail up front
 *   with `INSUFFICIENT_LIQUIDITY`; when it can, the dry-run must pay from the idle reserve
 *   without the non-default-market penalty.
 */
import { Transaction } from '@mysten/sui/transactions'
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils'
import { describe, expect, it } from 'vitest'
import { depositPTB, navi, withdrawPTB, VaultSdkError } from '../../src'
import type { Vault } from '../../src/types'
import {
  client,
  depositAmountFor,
  dryRun,
  getMainnetContext,
  MIN_GAS_BALANCE,
  rawToHuman,
  receiptsFor,
  report,
  requireBalanceChange,
  requireEvent,
  runLiveTests,
  SUI,
  vaultEventType
} from './context'

const IDLE = normalizeSuiAddress('0x0')
const GRAPHQL_URL = 'https://graphql.mainnet.sui.io/graphql'

async function idleVaults(): Promise<{ vault: Vault; idleBalance: bigint }[]> {
  const out: { vault: Vault; idleBalance: bigint }[] = []
  for (const vault of getMainnetContext().vaults) {
    if (vault.source !== 'navi' || vault.status !== 'open') continue
    const info = await navi.getVaultInfo(vault, { client, disableCache: true })
    if (normalizeSuiAddress(info.default_market) === IDLE) {
      out.push({ vault, idleBalance: BigInt(info.idle_balance.value) })
    }
  }
  return out
}

/** Recent depositors of `vault`, newest first, from its DepositEvent history. */
async function recentDepositors(vault: Vault): Promise<string[]> {
  const res = await fetch(GRAPHQL_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: `query($type: String!) { events(last: 50, filter: { type: $type }) { nodes { contents { json } } } }`,
      variables: { type: vaultEventType('navi', 'DepositEvent') }
    })
  })
  const body = (await res.json()) as {
    data?: { events: { nodes: { contents?: { json?: Record<string, unknown> } }[] } }
  }
  const owners = (body.data?.events.nodes ?? [])
    .map((n) => n.contents?.json)
    .filter((j) => j && normalizeSuiAddress(String(j.vault)) === normalizeSuiAddress(vault.id))
    .map((j) => normalizeSuiAddress(String(j!.sender)))
    .reverse()
  return [...new Set(owners)]
}

describe.skipIf(!runLiveTests)('idle default market', () => {
  it('deposits into every idle vault land in the idle reserve', async (testContext) => {
    const idle = await idleVaults()
    if (idle.length === 0) {
      report.add({
        api: 'depositPTB',
        title: 'Dry-run a deposit into an idle-default NAVI vault',
        status: 'skipped',
        purpose: 'Prove deposits into an idle-default vault build and land in the idle reserve.',
        reason: 'No open NAVI vault has default_market = 0x0 on chain right now.'
      })
      testContext.skip()
      return
    }

    for (const { vault } of idle) {
      const amount = depositAmountFor(vault)
      let owner: string | undefined
      for (const candidate of await recentDepositors(vault)) {
        const [{ balance: gas }, { balance: base }] = await Promise.all([
          client.getBalance({ owner: candidate, coinType: SUI }),
          client.getBalance({ owner: candidate, coinType: vault.assets.baseCoin.coinType })
        ])
        const needGas =
          normalizeStructTag(vault.assets.baseCoin.coinType) === SUI
            ? amount + MIN_GAS_BALANCE
            : MIN_GAS_BALANCE
        if (BigInt(gas.balance) >= needGas && BigInt(base.balance) >= amount) {
          owner = candidate
          break
        }
      }
      expect(owner, `no funded depositor found for idle vault ${vault.name}`).toBeDefined()

      const tx = new Transaction()
      await depositPTB(tx, vault, owner!, rawToHuman(amount, vault.assets.baseCoin.decimals), {
        client
      })
      const result = await dryRun(tx, owner!)
      const event = requireEvent(result, vaultEventType('navi', 'DepositEvent'), {
        vault: vault.id,
        sender: owner!,
        amount: amount.toString()
      })
      expect(normalizeSuiAddress(String(event.json?.pool_address))).toBe(IDLE)
      expect(
        BigInt(requireBalanceChange(result, owner!, vault.assets.baseCoin.coinType).amount)
      ).toBe(-amount)

      report.add({
        api: 'depositPTB',
        title: `Dry-run a deposit into idle-default vault ${vault.name}`,
        status: 'passed',
        purpose: 'Prove deposits into an idle-default vault build and land in the idle reserve.',
        data: { sender: owner, vaultId: vault.id, rawAmount: amount, event: event.json },
        validations: [
          'depositPTB built the transaction (no "default pool was not found").',
          'DepositEvent.pool_address is 0x0: the deposit went to the idle reserve.',
          'The base-coin balance decrease exactly equals the deposit amount.'
        ]
      })
    }
  }, 300_000)

  it('withdrawals from every idle vault are paid only from the idle reserve', async (testContext) => {
    const idle = await idleVaults()
    if (idle.length === 0) {
      testContext.skip()
      return
    }

    for (const { vault, idleBalance } of idle) {
      let holder: { owner: string; value: bigint } | undefined
      const info = await navi.getVaultInfo(vault, { client, disableCache: true })
      const totalAssets = BigInt(info.total_assets)
      const totalShares = BigInt(info.total_shares)
      for (const owner of await recentDepositors(vault)) {
        const receipts = await receiptsFor('navi', vault, owner)
        const shares = receipts.reduce((sum, r) => sum + r.shares, 0n)
        const { balance: gas } = await client.getBalance({ owner, coinType: SUI })
        if (shares > 0n && BigInt(gas.balance) >= MIN_GAS_BALANCE) {
          holder = { owner, value: (shares * totalAssets) / totalShares }
          break
        }
      }
      expect(holder, `no funded holder found for idle vault ${vault.name}`).toBeDefined()

      // A tenth of the holder's position, at least one raw unit.
      const amount = holder!.value / 10n > 0n ? holder!.value / 10n : 1n
      const human = rawToHuman(amount, vault.assets.baseCoin.decimals)
      const tx = new Transaction()

      if (idleBalance < amount) {
        let error: unknown
        try {
          await withdrawPTB(tx, vault, holder!.owner, { kind: 'amount', amount: human }, { client })
        } catch (e) {
          error = e
        }
        expect(error).toBeInstanceOf(VaultSdkError)
        expect((error as VaultSdkError).code).toBe('INSUFFICIENT_LIQUIDITY')
        report.add({
          api: 'withdrawPTB',
          title: `Withdraw beyond the idle reserve of ${vault.name}`,
          status: 'passed',
          purpose: 'An idle-default vault must not route a withdrawal through a lending market.',
          data: {
            owner: holder!.owner,
            idleBalance,
            rawAmount: amount,
            details: (error as VaultSdkError).details
          },
          validations: ['withdrawPTB failed up front with INSUFFICIENT_LIQUIDITY.']
        })
        continue
      }

      await withdrawPTB(tx, vault, holder!.owner, { kind: 'amount', amount: human }, { client })
      const result = await dryRun(tx, holder!.owner)
      const event = requireEvent(result, vaultEventType('navi', 'WithdrawEvent'), {
        vault: vault.id,
        sender: holder!.owner,
        amount: amount.toString()
      })
      expect(normalizeSuiAddress(String(event.json?.pool_address))).toBe(IDLE)
      // No non-default-market penalty: shares burned match the exchange rate (rounded up).
      const fair = (amount * totalShares + totalAssets - 1n) / totalAssets
      expect(BigInt(String(event.json?.shares_burned))).toBeLessThanOrEqual(fair + 1n)
      report.add({
        api: 'withdrawPTB',
        title: `Dry-run a withdrawal from the idle reserve of ${vault.name}`,
        status: 'passed',
        purpose: 'An idle-default vault pays withdrawals from the idle reserve without penalty.',
        data: { owner: holder!.owner, idleBalance, rawAmount: amount, event: event.json },
        validations: [
          'WithdrawEvent.pool_address is 0x0: paid from the idle reserve.',
          'shares_burned matches the exchange rate: no penalty.'
        ]
      })
    }
  }, 300_000)
})
