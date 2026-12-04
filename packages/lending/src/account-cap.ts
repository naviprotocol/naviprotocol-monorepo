/**
 * Account Capability Management for Lending Protocol
 *
 * This module provides functionality to create account capabilities for the lending protocol.
 * Account capabilities are required to interact with lending pools and manage positions.
 */

import { getConfig, DEFAULT_CACHE_TIME } from './config'
import type { CacheOption, EnvOption, ServiceOption, SuiClientOption } from './types'
import { Transaction, TransactionResult } from '@mysten/sui/transactions'
import { bcs } from '@mysten/sui/bcs'
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils'
import {
  devInspectTransaction,
  multiGetSuiObjects,
  parseTxValue,
  requestHeaders,
  suiClient,
  withCache,
  withSingleton
} from './utils'
import { getMarketConfig } from './market'
import { buildNaviOpenApiUrl, mergeServiceHeaders, resolveNaviOpenApiEndpoint } from './services'

/**
 * Create an account capability transaction in the PTB (Programmable Transaction Block)
 *
 * This function creates a new account capability for the lending protocol.
 * Account capabilities are required to perform lending operations such as
 * borrowing, repaying, and managing collateral positions.
 *
 * @param tx - The transaction block to add the account creation operation to
 * @param options - Optional environment configuration options
 * @returns The transaction call result for creating an account capability
 */
export async function createAccountCapPTB(tx: Transaction, options?: Partial<EnvOption>) {
  const config = await getConfig({
    cacheTime: DEFAULT_CACHE_TIME,
    ...options
  })
  return tx.moveCall({
    target: `${config.package}::lending::create_account`,
    arguments: []
  })
}

export async function getAccountCapOwnerPTB(
  tx: Transaction,
  accountCap: TransactionResult,
  options?: Partial<EnvOption>
) {
  const config = await getConfig({
    cacheTime: DEFAULT_CACHE_TIME,
    ...options
  })
  return tx.moveCall({
    target: `${config.package}::account::account_owner`,
    arguments: [accountCap]
  })
}

/**
 * Multiply Registry: maps a wallet to the lending AccountCaps it opened Multiply positions with.
 * Only deployed on mainnet prod.
 */
/** Type of the prod lending `AccountCap`, the only Cap type the Multiply Registry is used with. */
const PROD_ACCOUNT_CAP_TYPE =
  '0x66c91a8560cd64d73d93dd1ec7b61f3f21ad2f66553dd3d7038ca69255479bb7::account::AccountCap'

export const MULTIPLY_CAP_REGISTRY = Object.freeze({
  packageId: '0xe98ff1aab2414aa2e60d0561284d011b3c486d47313b51700a2691ad4d37b162',
  objectId: '0x1fb36a5acfcb96b75f0be8869fd6acebbe7586e3e271b81ae4cdcb8ae4ebdd39'
})

/**
 * The lending market each Multiply strategy lends in, by Registry strategy id, as of this SDK
 * release. A Cap only ever holds a position in its strategy's market. Retired strategies
 * included: 1 vsui-sui and 2 hasui-sui (isolated markets), 3 short-sui, 4 vSUI/SUI, 5 haSUI/SUI,
 * 6 long-sui and 7 USDSUI/USDC (main market). Every version of a strategy id has lent in the same
 * market.
 *
 * Strategies added later come from open-api, see `getMultiplyStrategyMarkets`; this table is the
 * fallback when open-api cannot be read.
 */
export const MULTIPLY_STRATEGY_MARKETS: Readonly<Record<number, string>> = Object.freeze({
  1: 'vsui-sui',
  2: 'hasui-sui',
  3: 'main',
  4: 'main',
  5: 'main',
  6: 'main',
  7: 'main'
})

const MULTIPLY_CONFIG_TIMEOUT = 5000

/**
 * Strategy id → market from open-api's `/navi/multiply/config`, which lists every registered
 * strategy. A strategy id listed under two markets, or under a market this SDK cannot resolve,
 * maps to undefined, so its Caps are queried in every market. Throws on any failure.
 */
const fetchMultiplyStrategyMarkets = withCache(
  withSingleton(
    async (
      options: Partial<ServiceOption & CacheOption>
    ): Promise<Record<number, string | undefined>> => {
      // The endpoint answers any query parameter with 400.
      const url = buildNaviOpenApiUrl('/navi/multiply/config', options)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), MULTIPLY_CONFIG_TIMEOUT)
      const json: any = await fetch(url, {
        headers: mergeServiceHeaders(requestHeaders, resolveNaviOpenApiEndpoint(options)),
        signal: controller.signal
      })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return res.json()
        })
        .finally(() => clearTimeout(timer))
      const strategies = json?.data?.strategies
      if (!Array.isArray(strategies)) throw new Error('Invalid /navi/multiply/config response')

      const markets: Record<number, string | undefined> = {}
      for (const strategy of strategies) {
        const id = Number(strategy?.registryKey?.strategyNumericId)
        if (!Number.isSafeInteger(id)) throw new Error('Invalid /navi/multiply/config response')
        let market: string | undefined = strategy?.market
        try {
          market = getMarketConfig(market as string, { env: 'prod' }).key
        } catch {
          market = undefined
        }
        markets[id] = id in markets && markets[id] !== market ? undefined : market
      }
      return markets
    }
  )
)

/**
 * The market of each Multiply strategy id: open-api's strategy config over the built-in
 * `MULTIPLY_STRATEGY_MARKETS`, so a strategy added after this SDK release still maps to its
 * market. Never throws: when open-api cannot be read it returns the built-in table and logs a
 * warning. A strategy id missing from both, or mapped to undefined, has no known market.
 */
export const getMultiplyStrategyMarkets = async (
  options?: Partial<ServiceOption & CacheOption>
): Promise<Readonly<Record<number, string | undefined>>> => {
  try {
    const loaded = await fetchMultiplyStrategyMarkets({
      cacheTime: DEFAULT_CACHE_TIME,
      ...(options?.services ? { services: options.services } : {}),
      ...(options?.disableCache ? { disableCache: true } : {})
    })
    return { ...MULTIPLY_STRATEGY_MARKETS, ...loaded }
  } catch (error) {
    console.warn(
      '[@naviprotocol/lending] Failed to load Multiply strategies, using the built-in markets',
      error
    )
    return MULTIPLY_STRATEGY_MARKETS
  }
}

export type MultiplyCap = {
  /** AccountCap object id, held by the wallet; the claim is made with it */
  accountCap: string
  /** Address of the Cap's lending account (its `owner` field); rewards accrue to it */
  accountOwner: string
  strategyNumericId: number
  strategyVersion: number
  /** The market the Cap lends in, or undefined when its strategy's market is not known */
  market?: string
}

/**
 * Get the AccountCaps a wallet registered for Multiply and still holds, retired strategies included.
 *
 * The Registry stores whatever address the wallet registered and is not updated when a Cap is
 * transferred, so each Cap is read from chain: one that is gone, not an `AccountCap`, or not held
 * by this wallet is left out, since the wallet cannot claim with it. A Cap registered under more
 * than one strategy is returned once.
 *
 * Each Cap holds its own lending account, so its rewards accrue to `accountOwner`, not the wallet.
 * Its market comes from `getMultiplyStrategyMarkets`, so open-api's `services` option applies.
 *
 * @returns The Caps with their strategy and market; empty off prod, where there is no Multiply Registry
 */
export const getUserMultiplyCaps = withCache(
  withSingleton(
    async (
      address: string,
      options?: Partial<SuiClientOption & EnvOption & CacheOption & ServiceOption>
    ): Promise<MultiplyCap[]> => {
      if ((options?.env ?? 'prod') !== 'prod') return []
      const client = options?.client ?? suiClient
      const wallet = normalizeSuiAddress(address)
      // Read alongside the Registry; never throws.
      const strategyMarkets = getMultiplyStrategyMarkets(options)
      const tx = new Transaction()
      tx.moveCall({
        target: `${MULTIPLY_CAP_REGISTRY.packageId}::multiply_registry::find_user_mul_account_caps`,
        arguments: [tx.object(MULTIPLY_CAP_REGISTRY.objectId), tx.pure.address(wallet)]
      })
      const result: any = await devInspectTransaction(client, {
        transactionBlock: tx,
        sender: wallet
      })
      // Returns (strategy ids, strategy versions, Cap addresses).
      const values = result?.results?.[0]?.returnValues
      if (values?.length !== 3) throw new Error('Unable to read the Multiply Registry')
      const ids = bcs.vector(bcs.u64()).parse(Uint8Array.from(values[0][0]))
      const versions = bcs.vector(bcs.u64()).parse(Uint8Array.from(values[1][0]))
      const capIds = bcs.vector(bcs.Address).parse(Uint8Array.from(values[2][0]))
      if (ids.length !== capIds.length || versions.length !== capIds.length) {
        throw new Error('Unable to read the Multiply Registry')
      }

      // One entry per Cap. A Cap under strategies in different markets keeps no market, so it is
      // queried in every market.
      const marketOf = await strategyMarkets
      const registered = new Map<string, Omit<MultiplyCap, 'accountOwner'>>()
      capIds.forEach((id, i) => {
        const accountCap = normalizeSuiAddress(id)
        const market = marketOf[Number(ids[i])]
        const seen = registered.get(accountCap)
        if (seen) {
          if (seen.market !== market) seen.market = undefined
          return
        }
        registered.set(accountCap, {
          accountCap,
          strategyNumericId: Number(ids[i]),
          strategyVersion: Number(versions[i]),
          market
        })
      })

      const caps: MultiplyCap[] = []
      const entries = [...registered.values()]
      for (let start = 0; start < entries.length; start += 50) {
        const batch = entries.slice(start, start + 50)
        const objects = await multiGetSuiObjects(client, {
          ids: batch.map((cap) => cap.accountCap),
          options: { showContent: true }
        })
        if (objects.length !== batch.length) throw new Error('Unable to read Multiply Caps')
        batch.forEach((cap, i) => {
          const object: any = objects[i]?.data
          const holder = object?.owner?.AddressOwner
          const fields = object?.content?.fields
          if (
            !object ||
            normalizeSuiAddress(object.objectId) !== cap.accountCap ||
            normalizeStructTag(object.type) !== normalizeStructTag(PROD_ACCOUNT_CAP_TYPE) ||
            !holder ||
            normalizeSuiAddress(holder) !== wallet ||
            !fields?.owner
          ) {
            return
          }
          caps.push({ ...cap, accountOwner: normalizeSuiAddress(fields.owner) })
        })
      }
      return caps
    }
  )
)
