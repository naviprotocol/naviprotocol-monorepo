/**
 * NAVI vaults whose `default_market` is the idle reserve (`0x0`).
 *
 * Since 2026-12-11 the two USDC vaults run this way: every deposit lands in the vault's
 * idle balance and every withdrawal is paid from it, while the curator moves funds between
 * the idle reserve and the lending markets. `navi_vault::deposit` / `withdraw` still take
 * typed Storage/Pool/incentive objects on the idle branch, so the builders must hand over a
 * real market of the vault instead of resolving `0x0` as a pool.
 *
 * Failure modes covered:
 *  1. Idle vault deposit throws "default pool was not found" (the 12-11 incident).
 *  2. Idle vault deposit hands over a disabled market, or one the lending SDK cannot resolve.
 *  3. Idle vault with no resolvable market fails without a clear error.
 *  4. Idle vault withdrawal draws from a lending market (`from_default_market = false`),
 *     which burns an extra 2% penalty and bypasses the idle reserve by design.
 *  5. Idle vault withdrawal larger than the idle balance builds a transaction that aborts
 *     on chain instead of failing up front with a usable error.
 *  6. A stale cached idle balance blocks a withdrawal the chain can pay.
 *  7. A withdraw-all against an idle vault is checked against the receipt's value,
 *     not the U64_MAX sentinel.
 *  8. Vaults with a lending default market change behaviour.
 */
import { bcs } from '@mysten/sui/bcs'
import { Transaction } from '@mysten/sui/transactions'
import { fromBase64, normalizeSuiAddress } from '@mysten/sui/utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Vault } from '../../src/types'

const IDLE = normalizeSuiAddress('0x0')
const POOL_A = normalizeSuiAddress('0xa001')
const POOL_B = normalizeSuiAddress('0xb002')
const POOL_C = normalizeSuiAddress('0xc003')
const DEFAULT_POOL = normalizeSuiAddress('0xd004')

vi.mock('@naviprotocol/lending', () => ({
  DEFAULT_CACHE_TIME: 1000,
  getPools: vi.fn(),
  getConfig: vi.fn(async () => ({}) as never),
  getPriceFeeds: vi.fn(async () => []),
  filterPriceFeeds: vi.fn(() => []),
  updateOraclePricesPTB: vi.fn(async () => {})
}))
vi.mock('../../src/protocols/navi/vault', () => ({
  getVaultInfo: vi.fn(),
  getVaultDefaultPool: vi.fn(),
  getVaultRewardRules: vi.fn(async () => [])
}))
vi.mock('../../src/protocols/navi/receipt', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/protocols/navi/receipt')>()
  return { ...actual, getVaultReceipts: vi.fn() }
})
vi.mock('../../src/protocols/navi/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/protocols/navi/utils')>()
  return {
    ...actual,
    getMarketConfig: vi.fn(async (market: string) => ({
      market,
      storage: normalizeSuiAddress(`0x5${market === 'main' ? '0' : '1'}`),
      priceOracle: normalizeSuiAddress('0x0ac1'),
      incentiveV2: normalizeSuiAddress('0x11c2'),
      incentiveV3: normalizeSuiAddress('0x11c3')
    }))
  }
})

import { getPools } from '@naviprotocol/lending'
import { depositPTB, withdrawPTB } from '../../src/protocols/navi/ptb'
import { getVaultReceipts } from '../../src/protocols/navi/receipt'
import { getVaultDefaultPool, getVaultInfo } from '../../src/protocols/navi/vault'
import { VaultSdkError } from '../../src/error'

const OWNER = normalizeSuiAddress('0xabcd')
const PACKAGE = normalizeSuiAddress('0x11a1')

const vault: Vault = {
  id: normalizeSuiAddress('0x9e5f'),
  source: 'navi',
  protocol: 'navi',
  name: 'USDC VAULT',
  riskLevel: null,
  status: 'open',
  apy: { avg7d: null, avg30d: null, instant: null, target: null },
  assets: { baseCoin: { coinType: '0x2::sui::SUI', decimals: 9, symbol: 'SUI' } },
  totalStaked: null,
  totalStakedUsd: null,
  totalShares: null,
  exchangeRate: null,
  coinPrice: null,
  minInvestment: null,
  stakeCapAmount: null,
  lockup: null,
  navi: { package: PACKAGE }
}

type MarketSpec = { pool: string; status?: 'Active' | 'Disabled' }

function vaultInfo(opts: { defaultMarket: string; idle: bigint; markets: MarketSpec[] }) {
  return {
    total_assets: '1000',
    total_shares: '1000',
    default_market: opts.defaultMarket,
    idle_balance: { value: opts.idle.toString() },
    markets: {
      contents: opts.markets.map((m) => ({
        key: m.pool,
        value: {
          storage_address: normalizeSuiAddress('0x570'),
          status: { $kind: m.status ?? 'Active', [m.status ?? 'Active']: true }
        }
      }))
    }
  }
}

/** Pools the lending SDK can resolve, with the lending market each one lives in. */
function lendingPools(pools: Record<string, string>) {
  vi.mocked(getPools).mockImplementation(
    async (opts: any) =>
      (opts.pools as string[])
        .filter((id) => pools[normalizeSuiAddress(id)])
        .map((id) => ({ market: pools[normalizeSuiAddress(id)], contract: { pool: id } })) as never
  )
}

function moveCalls(tx: Transaction, fn: string) {
  return tx
    .getData()
    .commands.filter((c) => c.$kind === 'MoveCall')
    .map((c) => c.MoveCall as { function: string; arguments: unknown[] })
    .filter((c) => c.function === fn)
}

function objectId(tx: Transaction, argument: unknown) {
  const input = tx.getData().inputs[(argument as { Input: number }).Input]
  const id = input.UnresolvedObject?.objectId ?? input.Object?.SharedObject?.objectId
  return normalizeSuiAddress(id!)
}

function pure(tx: Transaction, argument: unknown, kind: 'u64' | 'bool') {
  const input = tx.getData().inputs[(argument as { Input: number }).Input]
  const bytes = fromBase64(input.Pure!.bytes)
  return kind === 'u64' ? bcs.u64().parse(bytes) : bcs.bool().parse(bytes)
}

async function caught(promise: Promise<unknown>) {
  try {
    await promise
  } catch (error) {
    return error as VaultSdkError
  }
  throw new Error('expected a VaultSdkError')
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(getVaultReceipts).mockResolvedValue([
    { id: normalizeSuiAddress('0xa'), shares: 1_000n }
  ] as never)
  lendingPools({ [POOL_A]: 'main', [POOL_B]: 'main', [DEFAULT_POOL]: 'main' })
})

describe('depositPTB with the idle reserve as default market', () => {
  it('1. builds the deposit with a real market of the vault instead of failing', async () => {
    vi.mocked(getVaultInfo).mockResolvedValue(
      vaultInfo({
        defaultMarket: IDLE,
        idle: 0n,
        markets: [{ pool: POOL_A }, { pool: POOL_B }]
      }) as never
    )
    const tx = new Transaction()
    await depositPTB(tx, vault, OWNER, 100n, { coin: tx.object(normalizeSuiAddress('0xc01')) })

    const [deposit] = moveCalls(tx, 'deposit')
    // (vault, receipt, clock, storage, pool, coin, amount, incentive_v2, incentive_v3)
    expect(objectId(tx, deposit.arguments[4])).toBe(POOL_A)
    expect(objectId(tx, deposit.arguments[3])).toBe(normalizeSuiAddress('0x50'))
    expect(getVaultDefaultPool).not.toHaveBeenCalled()
  })

  it('2. skips disabled markets and markets the lending SDK cannot resolve', async () => {
    vi.mocked(getVaultInfo).mockResolvedValue(
      vaultInfo({
        defaultMarket: IDLE,
        idle: 0n,
        markets: [{ pool: POOL_A, status: 'Disabled' }, { pool: POOL_C }, { pool: POOL_B }]
      }) as never
    )
    const tx = new Transaction()
    await depositPTB(tx, vault, OWNER, 100n, { coin: tx.object(normalizeSuiAddress('0xc01')) })
    expect(objectId(tx, moveCalls(tx, 'deposit')[0].arguments[4])).toBe(POOL_B)
  })

  it('3. fails with VAULT_CONFIG_INVALID when no market of the vault resolves', async () => {
    vi.mocked(getVaultInfo).mockResolvedValue(
      vaultInfo({ defaultMarket: IDLE, idle: 0n, markets: [{ pool: POOL_C }] }) as never
    )
    const tx = new Transaction()
    const error = await caught(
      depositPTB(tx, vault, OWNER, 100n, { coin: tx.object(normalizeSuiAddress('0xc01')) })
    )
    expect(error.code).toBe('VAULT_CONFIG_INVALID')
  })
})

describe('withdrawPTB with the idle reserve as default market', () => {
  it('4. pays from the idle reserve (from_default_market = true) when it covers the amount', async () => {
    vi.mocked(getVaultInfo).mockResolvedValue(
      vaultInfo({ defaultMarket: IDLE, idle: 500n, markets: [{ pool: POOL_A }] }) as never
    )
    const tx = new Transaction()
    await withdrawPTB(tx, vault, OWNER, { kind: 'amount', amount: 300n })

    const [withdraw] = moveCalls(tx, 'withdraw')
    // (vault, receipt, clock, oracle, storage, pool, amount, min_out, from_default_market, ...)
    expect(objectId(tx, withdraw.arguments[5])).toBe(POOL_A)
    expect(pure(tx, withdraw.arguments[6], 'u64')).toBe('300')
    expect(pure(tx, withdraw.arguments[8], 'bool')).toBe(true)
  })

  it('5. fails up front with INSUFFICIENT_LIQUIDITY instead of drawing from a market', async () => {
    vi.mocked(getVaultInfo).mockResolvedValue(
      vaultInfo({ defaultMarket: IDLE, idle: 200n, markets: [{ pool: POOL_A }] }) as never
    )
    const tx = new Transaction()
    const error = await caught(withdrawPTB(tx, vault, OWNER, { kind: 'amount', amount: 300n }))
    expect(error.code).toBe('INSUFFICIENT_LIQUIDITY')
    expect(error.details).toMatchObject({ availableAmount: '200', requestedAmount: '300' })
    expect(moveCalls(tx, 'withdraw')).toHaveLength(0)
  })

  it('6. re-reads the vault before refusing, so a stale cached idle balance does not block', async () => {
    vi.mocked(getVaultInfo).mockImplementation(
      async (_vault: unknown, opts: any) =>
        vaultInfo({
          defaultMarket: IDLE,
          idle: opts?.disableCache ? 1_000n : 0n,
          markets: [{ pool: POOL_A }]
        }) as never
    )
    const tx = new Transaction()
    await withdrawPTB(tx, vault, OWNER, { kind: 'amount', amount: 300n })
    expect(moveCalls(tx, 'withdraw')).toHaveLength(1)
    expect(getVaultInfo).toHaveBeenCalledWith(
      vault,
      expect.objectContaining({ disableCache: true })
    )
  })

  it('7. checks a withdraw-all against the receipt value, not the U64_MAX sentinel', async () => {
    // Rate 1000 assets / 1000 shares: the 1000-share receipt is worth 1000.
    vi.mocked(getVaultInfo).mockResolvedValue(
      vaultInfo({ defaultMarket: IDLE, idle: 999n, markets: [{ pool: POOL_A }] }) as never
    )
    const short = await caught(withdrawPTB(new Transaction(), vault, OWNER, { kind: 'all' }))
    expect(short.code).toBe('INSUFFICIENT_LIQUIDITY')
    expect(short.details).toMatchObject({ requestedAmount: '1000' })

    vi.mocked(getVaultInfo).mockResolvedValue(
      vaultInfo({ defaultMarket: IDLE, idle: 1_000n, markets: [{ pool: POOL_A }] }) as never
    )
    const tx = new Transaction()
    await withdrawPTB(tx, vault, OWNER, { kind: 'all' })
    expect(moveCalls(tx, 'withdraw')).toHaveLength(1)
  })
})

describe('vaults with a lending default market (unchanged)', () => {
  beforeEach(() => {
    vi.mocked(getVaultInfo).mockResolvedValue(
      vaultInfo({
        defaultMarket: DEFAULT_POOL,
        idle: 0n,
        markets: [{ pool: POOL_A }, { pool: DEFAULT_POOL }]
      }) as never
    )
    vi.mocked(getVaultDefaultPool).mockResolvedValue({
      market: 'main',
      contract: { pool: DEFAULT_POOL }
    } as never)
  })

  it('8a. deposits into the default pool', async () => {
    const tx = new Transaction()
    await depositPTB(tx, vault, OWNER, 100n, { coin: tx.object(normalizeSuiAddress('0xc01')) })
    expect(objectId(tx, moveCalls(tx, 'deposit')[0].arguments[4])).toBe(DEFAULT_POOL)
  })

  it('8b. withdraws from the default pool with no idle-balance check', async () => {
    const tx = new Transaction()
    await withdrawPTB(tx, vault, OWNER, { kind: 'amount', amount: 300n })
    const [withdraw] = moveCalls(tx, 'withdraw')
    expect(objectId(tx, withdraw.arguments[5])).toBe(DEFAULT_POOL)
    expect(pure(tx, withdraw.arguments[8], 'bool')).toBe(true)
  })
})
