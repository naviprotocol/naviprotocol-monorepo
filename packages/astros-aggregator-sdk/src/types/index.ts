/**
 * Astros Aggregator Type Definitions
 *
 * This module contains type definitions for the DEX aggregator functionality,
 * including supported DEXes, quote structures, and swap options.
 *
 * @module AstrosAggregatorTypes
 */

import type {
  TransactionObjectArgument as TransactionObjectArgumentType,
  TransactionResult as TransactionResultType
} from '@mysten/sui/transactions'
import type { OriginLookup } from '../libs/Aggregator/routeContracts'

export type SingleCoinTransactionResult = TransactionResultType &
  readonly [TransactionObjectArgumentType]

export type NaviAggregatorCoreClient = {
  core: unknown
}

export type NaviAggregatorCoreApi = {
  listCoins(options: any): Promise<any>
  getTransaction(options: any): Promise<any>
  simulateTransaction(options: any): Promise<any>
  executeTransaction(options: any): Promise<any>
}

export type NaviAggregatorCoinClient = NaviAggregatorCoreClient & {
  /** @deprecated Use `core.listCoins` on the injected v2 Core API client. */
  getCoins?(options: any): Promise<any>
}

export type NaviAggregatorTransactionQueryClient = NaviAggregatorCoreClient & {
  /** @deprecated Use `core.getTransaction` on the injected v2 Core API client. */
  getTransactionBlock?(options: any): Promise<any>
}

export type NaviAggregatorDryRunClient = NaviAggregatorCoreClient & {
  /** @deprecated Use `core.simulateTransaction` on the injected v2 Core API client. */
  dryRunTransactionBlock?(options: any): Promise<any>
}

export type NaviAggregatorExecutionClient = NaviAggregatorCoreClient & {
  /** @deprecated Use `core.executeTransaction` on the injected v2 Core API client. */
  executeTransactionBlock?(options: any): Promise<any>
}

export type NaviAggregatorTransactionStatus = {
  status: 'success' | 'failure' | (string & {})
  error?: string
}

export type NaviAggregatorTransactionResult = {
  [key: string]: unknown
  digest?: string
  effects?: {
    status?: NaviAggregatorTransactionStatus
    [key: string]: unknown
  }
  events: Array<{
    type: string
    parsedJson?: unknown
    [key: string]: unknown
  }>
  balanceChanges: Array<{
    owner?: unknown
    amount: string
    coinType?: string
    [key: string]: unknown
  }>
  objectChanges: Array<{
    type?: string
    objectId?: string
    owner?: unknown
    [key: string]: unknown
  }>
  raw?: unknown
}

export type NaviAggregatorDryRunResult = {
  effects?: {
    status?: NaviAggregatorTransactionStatus
    [key: string]: unknown
  }
  events: Array<{
    type: string
    parsedJson?: unknown
    [key: string]: unknown
  }>
  balanceChanges: Array<{
    owner?: unknown
    amount: string
    coinType?: string
    [key: string]: unknown
  }>
  objectChanges: Array<{
    type?: string
    objectId?: string
    owner?: unknown
    [key: string]: unknown
  }>
  raw?: unknown
}

/**
 * Enumeration of supported decentralized exchanges (DEXes)
 *
 * This enum defines all the DEX protocols that the aggregator can interact with
 * to find the best swap routes and execute trades.
 */
export enum Dex {
  /** Cetus DEX protocol */
  CETUS = 'cetus',
  /** Turbos DEX protocol */
  TURBOS = 'turbos',
  /** Kriya V2 DEX protocol */
  KRIYA_V2 = 'kriyaV2',
  /** Kriya V3 DEX protocol */
  KRIYA_V3 = 'kriyaV3',
  /** Aftermath DEX protocol */
  AFTERMATH = 'aftermath',
  /** DeepBook DEX protocol */
  DEEPBOOK = 'deepbook',
  /** Bluefin DEX protocol */
  BLUEFIN = 'bluefin',
  /** vSui DEX protocol */
  VSUI = 'vSui',
  /** haSui DEX protocol */
  HASUI = 'haSui',
  /** Magma DEX protocol */
  MAGMA = 'magma',
  /** Momentum DEX protocol */
  MOMENTUM = 'momentum',
  /** FlowX DEX protocol */
  FLOWX = 'flowx',
  /** Magma ALMM DEX protocol */
  MAGMA_ALMM = 'magmaAlmm',
  /** Cetus DLMM DEX protocol */
  CETUS_DLMM = 'cetusDlmm',
  /** AlphaFi liquid staking (SUI <-> stSUI) */
  ALPHAFI = 'alphafi',
  /** SpringSui liquid staking (SUI <-> Suilend LSTs: sSUI, xSUI, lofiSUI, ...) */
  SPRINGSUI = 'springSui',
  /** Haedal WAL liquid staking (WAL -> haWAL only) */
  HAWAL = 'haWal',
  /** Aftermath liquid staking (SUI <-> afSUI) */
  AFSUI = 'afSui',
  /** FlowX AMM v2 (constant product); FlowX CLMM is FLOWX */
  FLOWX_AMM = 'flowxAmm'
}

/**
 * Quote information for a swap operation
 *
 * This type contains all the information needed to execute a swap,
 * including available routes, amounts, and token details.
 */
/**
 * A single swap route/path returned by the aggregator. Core fields are typed for
 * consumer hints; `info_for_ptb` and other DEX-specific fields stay open via the
 * index signature because their shape varies per provider.
 */
export type SwapRoute = {
  /** Aggregate input amount routed through this path */
  amount_in?: string
  /** Aggregate output amount from this path */
  amount_out?: string
  /** Ordered hops of this route */
  path?: Array<{
    id?: string
    provider?: string
    from?: string
    target?: string
    a2b?: boolean
    type?: string
    fee_rate?: number | string
    info_for_ptb?: Record<string, any>
    [key: string]: any
  }>
  [key: string]: any
}

export type Quote = {
  /** Available swap routes from different DEXes */
  routes: SwapRoute[]
  /** Input amount for the swap */
  amount_in: string
  /** Output amount from the swap */
  amount_out: string
  /** Source token address */
  from: string
  /** Target token address */
  target: string
  /** List of DEXes used in the routes */
  dexList: Dex[]
  /**
   * Contract addresses the router approves for the DEXes in these routes (router API, optional).
   * Used only after the SDK verifies their on-chain lineage; see libs/Aggregator/routeContracts.ts.
   */
  contracts?: { v: number; items: Record<string, { package: string; api: number }> }
  /** Source token information */
  from_token?: {
    /** Token contract address */
    address: string
    /** Token decimal places */
    decimals: number
    /** Current token price */
    price: number
  }
  /** Target token information */
  to_token?: {
    /** Token contract address */
    address: string
    /** Token decimal places */
    decimals: number
    /** Current token price */
    price: number
  }
  /** Whether the quote has passed the dry run. If false, the quote is strongly recommended to be discarded. */
  is_accurate?: boolean
  /** If dry run fails, the trace id of the quote. */
  trace_id?: string
  /** Whether the quote has a high price impact. If true, it is suggested to proceed with caution. */
  high_price_impact: boolean
}

/**
 * Fee configuration for swap operations
 */
export type FeeOption = {
  /** Fee amount in basis points (1/10000) */
  fee: number
  /** Address to receive the fee */
  receiverAddress: string
}

/**
 * Options for swap operations
 *
 * This type configures various aspects of the swap process including
 * DEX selection, routing depth, and fee handling.
 */
export type SwapOptions = {
  /** Custom base URL for the aggregator API */
  baseUrl?: string
  /** List of DEXes to use for routing */
  dexList?: Dex[]
  /** Whether the amount is input amount (true) or output amount (false) */
  byAmountIn?: boolean
  /** Maximum routing depth for finding optimal paths */
  depth?: number
  /** Fee configuration for the swap */
  feeOption?: FeeOption
  /** Whether to print debug information */
  ifPrint?: boolean
  /** Service fee configuration */
  serviceFee?: FeeOption
  /** Slippage tolerance as a ratio (e.g., 0.01 for 1%). Only used in swapPTB, not in getQuote. If provided, it will be used to calculate minAmountOut instead of using the minAmountOut parameter. */
  slippage?: number
  /**
   * Lineage lookup for contract addresses delivered with the route (`quote.contracts`). Defaults to
   * the public mainnet fullnode; production apps should pass their own node, e.g.
   * `originLookupFromGrpcClient(suiGrpcClient)`. Only called when the router delivers a package
   * that differs from the built-in one.
   */
  routeContractLookup?: OriginLookup
  /** Optional NAVI service endpoints used by SDK-internal API calls. */
  services?: {
    naviOpenApi?: {
      baseUrl?: string
      headers?: Record<string, string>
    }
  }
}

/**
 * Caching configuration options
 */
export type CacheOption = {
  /** Whether to disable caching for this operation */
  disableCache?: boolean
  /** Cache expiration time in milliseconds */
  cacheTime?: number
}
