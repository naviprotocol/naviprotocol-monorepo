import { SuiGrpcClient } from '@mysten/sui/grpc'
import { normalizeSuiAddress } from '@mysten/sui/utils'
import { DEFAULT_CACHE_TIME, getPools, type Pool } from '@naviprotocol/lending'
import { Vault } from '../../types'
import { vaultErrors } from '../../error'
import { checkVault, getLendingEnv } from './utils'
import { getVaultDefaultPool, getVaultInfo } from './vault'

/**
 * The `default_market` value of a vault whose default market is its idle reserve: deposits
 * stay in the vault's `idle_balance` and withdrawals are paid from it, while the curator
 * moves funds between the reserve and the lending markets.
 */
export const IDLE_MARKET = normalizeSuiAddress('0x0')

/**
 * Whether a `default_market` value is the idle reserve rather than a lending pool.
 *
 * @param market - A vault's `default_market` (any address form)
 * @returns true for `0x0`
 */
export function isIdleMarket(market: string): boolean {
  return normalizeSuiAddress(market) === IDLE_MARKET
}

/** Where a NAVI vault deposit or withdrawal goes, see {@link getVaultMarketTarget}. */
export type VaultMarketTarget = {
  /** True when the default market is the idle reserve. */
  idle: boolean
  /**
   * The lending pool whose Storage/Pool/incentive objects the `navi_vault::deposit` and
   * `withdraw` calls take. For an idle vault the contract settles against the idle reserve
   * and only needs these objects to be typed correctly, so this is the vault's first active
   * market the lending SDK resolves.
   */
  pool: Pool
}

/**
 * Resolves the lending pool a deposit or withdrawal is built against.
 *
 * A vault with a lending default market resolves to that market's pool, exactly like
 * {@link getVaultDefaultPool}. A vault whose default market is the idle reserve
 * ({@link IDLE_MARKET}) resolves to its first active market that the lending SDK knows:
 * `navi_vault::deposit`/`withdraw` still take typed lending objects on the idle branch.
 *
 * @param vault - The NAVI vault. Must carry `vault.navi` config
 * @param options - Optional client override
 * @param options.client - gRPC client used to read the vault object. Defaults to a mainnet client
 * @returns Promise<VaultMarketTarget>
 * @throws VaultSdkError with code `VAULT_UNSUPPORTED` when `vault` is not a NAVI vault, or
 *         `VAULT_CONFIG_INVALID` when no usable lending pool can be resolved
 */
export async function getVaultMarketTarget(
  vault: Vault,
  options?: { client?: SuiGrpcClient }
): Promise<VaultMarketTarget> {
  checkVault(vault)
  const info = await getVaultInfo(vault, { ...options, cacheTime: DEFAULT_CACHE_TIME })
  if (!isIdleMarket(info.default_market)) {
    return { idle: false, pool: await getVaultDefaultPool(vault, options) }
  }

  const candidates = info.markets.contents
    .filter((market) => (market.value.status as { $kind?: string })?.$kind !== 'Disabled')
    .map((market) => normalizeSuiAddress(market.key))
  const pools = candidates.length
    ? await getPools({
        pools: candidates,
        env: getLendingEnv(vault),
        cacheTime: DEFAULT_CACHE_TIME
      })
    : []
  for (const candidate of candidates) {
    const pool = pools.find((p) => normalizeSuiAddress(p.contract.pool) === candidate)
    if (pool) return { idle: true, pool }
  }
  throw vaultErrors.vaultConfigInvalid(
    vault.id,
    'default market is the idle reserve and none of the vault markets resolves to a lending pool',
    { defaultMarket: IDLE_MARKET, markets: candidates }
  )
}

/**
 * Asserts an idle-default vault's reserve can pay `amount`.
 *
 * Reads the cached vault object first and re-reads it uncached before refusing, so a stale
 * cache never blocks a withdrawal the chain can pay. The contract enforces the same bound;
 * this only turns its abort into a typed error before anything is built or signed.
 *
 * @param vault - The NAVI vault, whose default market is the idle reserve
 * @param amount - Raw base units the withdrawal pays out
 * @param options - Optional client override
 * @throws VaultSdkError with code `INSUFFICIENT_LIQUIDITY` when the reserve holds less
 */
export async function assertIdleLiquidity(
  vault: Vault,
  amount: bigint,
  options?: { client?: SuiGrpcClient }
) {
  const cached = await getVaultInfo(vault, { ...options, cacheTime: DEFAULT_CACHE_TIME })
  if (BigInt(cached.idle_balance.value) >= amount) return
  const fresh = await getVaultInfo(vault, { ...options, disableCache: true })
  const available = BigInt(fresh.idle_balance.value)
  if (available >= amount) return
  throw vaultErrors.insufficientLiquidity(vault.id, amount, available)
}
