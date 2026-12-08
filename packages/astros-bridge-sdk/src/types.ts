/**
 * Astros Bridge SDK Type Definitions
 *
 * This module contains type definitions for the cross-chain bridge functionality,
 * including chain information, token details, swap quotes, and transaction tracking.
 *
 * @module AstrosBridgeTypes
 */

import type { Transaction } from '@mysten/sui/transactions'

/**
 * Blockchain network information
 *
 * This type defines the properties of a supported blockchain network
 * for cross-chain bridging operations.
 */
export type Chain = {
  /** Unique chain identifier */
  id: number
  /** Human-readable chain name */
  name: string
  /** URL to chain icon/logo */
  iconUrl: string
  /** Native currency of the chain */
  nativeCurrency: Token
  /** RPC endpoint configuration */
  rpcUrl: {
    /** Default RPC URL for the chain */
    default: string
  }
  /** Block explorer configuration */
  blockExplorers: {
    /** Default block explorer */
    default: {
      /** Explorer URL */
      url: string
      /** Explorer name */
      name: string
    }
  }
}

/**
 * Token information for cross-chain operations
 *
 * This type defines the properties of a token that can be bridged
 * between different blockchain networks.
 */
export type Token = {
  /** Token contract address */
  address: string
  /** Chain ID where this token exists */
  chainId: number
  /** Token decimal places */
  decimals: number
  /** URL to token logo */
  logoURI: string
  /** Human-readable token name */
  name: string
  /** Name of the chain where this token exists */
  chainName: string
  /** Token symbol/ticker */
  symbol: string
  /** Whether this token is suggested for users */
  isSuggest: boolean
  /** Whether this token is verified */
  isVerify: boolean
  /** Token categories/tags */
  category: string[]
}

/**
 * Options for bridge swap operations
 */
export type BridgeSwapOptions = {
  /** Slippage tolerance in basis points (1/10000) */
  slippageBps?: number
  /** Referrer fee in basis points (1/10000) */
  referrerBps?: number
  /** Mode of a CCTP route; omitted → the API picks (Fast when available) */
  cctpMode?: CctpMode
  /**
   * Destination wallet address. Required for CCTP routes: without it the API only returns
   * Mayan routes, since the CCTP mint recipient is derived from it.
   */
  toAddress?: string
}

/** Circle CCTP v2 transfer speed */
export type CctpMode = 'fast' | 'standard'

/** `info_for_bridge` of a quote whose `provider` is `'CCTP'` (set by the bridge API, read-only) */
export type CctpBridgeInfo = {
  /** Quote id, reported back with the source transaction */
  quoteId: string
  /** Quote time in ms; quotes older than 5 minutes are refused */
  quotedAt: number
  mode: CctpMode
  supportedModes: { mode: CctpMode; fee: string; amountOut: string; etaSeconds: number }[]
  srcDomain: number
  dstDomain: number
  /** Burn amount in USDC base units */
  amount: string
  /** Max fee in USDC base units */
  maxFee: string
  minFinalityThreshold: 1000 | 2000
  /** Circle Forwarding Service mints on the destination */
  forward: boolean
  /** The bridge API claims on the destination (transfers into Sui) */
  claimRequired: boolean
  /** Hex hook data, `'0x'` for none */
  hookData: string
  /** bytes32 hex */
  mintRecipient: string
  /** bytes32 hex, always zero */
  destinationCaller: string
  /** Current Circle package / object ids, present when the source chain is Sui */
  suiPackages?: {
    tokenMessengerMinter: string
    messageTransmitter: string
    stablecoinHandler: string
    tmmState: string
    mtState: string
    handlerState: string
    usdcTreasury: string
  }
}

/**
 * Quote information for a cross-chain swap
 *
 * This type contains all the information needed to execute a cross-chain swap,
 * including amounts, tokens, fees, and routing information.
 */
export type BridgeSwapQuote = {
  /** Bridge provider name */
  provider: string
  /** Input amount for the swap */
  amount_in: string
  /** Output amount from the swap */
  amount_out: string
  /** Slippage tolerance in basis points */
  slippage_bps: number
  /** Minimum output amount after slippage */
  min_amount_out: string
  /** Source token information */
  from_token: Token
  /** Target token information */
  to_token: Token
  /** Total fee for the bridge operation */
  total_fee: string
  /** Estimated time for the bridge operation */
  spend_duration: number
  /** Additional information for the bridge provider */
  info_for_bridge: any
  /** Token path for the bridge operation */
  path: {
    /** Token in the path */
    token: Token
    /** Amount for this step (optional) */
    amount?: string
  }[]
}

/**
 * Available bridge routes for a swap
 */
export type BridgeRoutes = {
  /** Array of available bridge swap quotes */
  routes: BridgeSwapQuote[]
}

/**
 * Status of a bridge swap transaction
 */
export type BridgeSwapStatus = 'processing' | 'completed' | 'fail'

/**
 * Complete bridge swap transaction information
 *
 * This type contains comprehensive information about a cross-chain swap
 * transaction, including status tracking, amounts, and transaction hashes.
 */
export type BridgeSwapTransaction = {
  /** Unique transaction identifier */
  id: string
  /** Current transaction status */
  status: BridgeSwapStatus
  /** Last update timestamp */
  lastUpdateAt: string
  /** Source chain ID */
  sourceChainId: number
  /** Destination chain ID */
  destChainId: number
  /** Source wallet address */
  walletSourceAddress: string
  /** Destination wallet address */
  walletDestAddress: string
  /** Total fee amount */
  totalFeeAmount: string
  /** Source token details */
  sourceToken: {
    /** Token address */
    address: string
    /** Token symbol */
    symbol: string
    /** Token decimals */
    decimals: number
  }
  /** Destination token details */
  destToken: {
    /** Token address */
    address: string
    /** Token symbol */
    symbol: string
    /** Token decimals */
    decimals: number
  }
  /** Whether this includes a swap operation */
  hasSwap: boolean
  /** Bridge provider name */
  bridgeProvider: string
  /** Bridge operation status */
  bridgeStatus: BridgeSwapStatus
  /** Bridge source token details */
  bridgeFromToken: {
    /** Token address */
    address: string
    /** Token symbol */
    symbol: string
    /** Token decimals */
    decimals: number
  }
  /** Bridge destination token details */
  bridgeToToken: {
    /** Token address */
    address: string
    /** Token symbol */
    symbol: string
    /** Token decimals */
    decimals: number
  }
  /** Bridge source amount */
  bridgeFromAmount: string
  /** Bridge destination amount */
  bridgeToAmount: string
  /** Bridge start timestamp */
  bridgeStartAt: string
  /** Bridge end timestamp (optional) */
  bridgeEndAt?: string
  /** Bridge fee amount */
  bridgeFeeAmount: string
  /** Source chain transaction hash */
  bridgeSourceTxHash: string
  /** Destination chain transaction hash (optional) */
  bridgeDestTxHash?: string
  /** Refund transaction hash (optional) */
  bridgeRefundTxHash?: string
  /** Block explorer link (optional) */
  explorerLink?: string
  /** Mayan-specific data (optional) */
  mayan?: any
  /** CCTP-specific data (optional) */
  cctp?: {
    mode: CctpMode
    claimRequired: boolean
    /** Bridge API status of the transfer */
    status: string
    /** 2000 on a Fast transfer means Circle fell back to Standard */
    finalityExecuted?: number
    /** Whether the SDK's report reached the bridge API (see `reportCctpTransaction`) */
    reported?: boolean
  }
}

export type NaviBridgeSuiNetwork = 'mainnet' | 'testnet' | 'devnet'

export type NaviBridgeSuiCoreApi = {
  getMoveFunction(options: any): Promise<any>
  getObjects(options: any): Promise<any>
  getBalance(options: any): Promise<any>
  listCoins(options: any): Promise<any>
  getObject(options: any): Promise<any>
  getCurrentSystemState(options?: any): Promise<any>
  getChainIdentifier(options?: any): Promise<any>
  simulateTransaction(options: any): Promise<any>
  executeTransaction?(options: any): Promise<any>
  waitForTransaction?(options: any): Promise<any>
  resolveTransactionPlugin?(): any
}

export type NaviBridgeSuiBuildClient = {
  core: NaviBridgeSuiCoreApi
}

export type NaviBridgeSuiProvider = NaviBridgeSuiBuildClient & {
  network?: string
  executeTransaction?(options: any): Promise<any>
  waitForTransaction?(options: any): Promise<any>
}

type SuiWalletConnectionBase = {
  /**
   * Optional explicit build client for third-party Sui transaction builders.
   * This is intended for compatibility with Mayan routes that still fail Sui v2
   * gRPC/Core transaction resolution. Pass a full explicit `legacyJsonRpc`
   * client here only for that documented internal adapter boundary; execution,
   * waiting, and SDK-level simulation stay on `provider`.
   */
  buildClient?: NaviBridgeSuiBuildClient
  gasBudget?: number
  /**
   * How a Sui-source pre-swap into USDC is requested from Mayan when a referrer is set, for MCTP
   * and Fast MCTP (Circle CCTP v2) quotes alike.
   * - `default` (or omitted): unchanged behaviour.
   * - `mayan`: the pre-swap is requested without the referrer, so Mayan builds it on the same
   *   router its quote was priced on. The bridge calls are unchanged: an auction order keeps
   *   the referrer and its fee, and non-auction MCTP orders never carry one (Fast MCTP orders
   *   carry it whether or not they are auctions). The full transaction is simulated before
   *   signing. A pre-swap that misses the order's minimum, or comes back malformed from
   *   Mayan, is rebuilt from the same quote, for at most three
   *   builds and never past the quote deadline. Quote minimums are never lowered. A missed
   *   minimum on the last build, or a passed deadline, throws with
   *   `code: 'BRIDGE_QUOTE_EXPIRED'` and the caller should fetch a fresh quote; other failures
   *   are thrown as is.
   */
  preswapRouting?: 'default' | 'mayan'
  signTransaction: (data: { transaction: Transaction }) => Promise<{
    bytes: string
    signature: string
  }>
}

export type SuiWalletConnection = SuiWalletConnectionBase &
  (
    | {
        provider: NaviBridgeSuiProvider
        /** @deprecated Sui-source bridge now uses the injected v2 Core/gRPC client. */
        rpcUrl: string
      }
    | {
        provider: NaviBridgeSuiProvider & { network: NaviBridgeSuiNetwork }
        rpcUrl?: string
      }
  )

export type SolanaWalletConnection = {
  signTransaction: (transaction: unknown) => Promise<unknown>
  connection: unknown
  extraRpcs?: string[]
  sendOptions?: unknown
  jitoOptions?: unknown
}

export type EVMWalletConnection = {
  overrides?: unknown
  signer: unknown
  permit?: unknown
  waitForTransaction: (data: { hash: string; confirmations: number }) => Promise<void>
}

export type WalletConnection = {
  sui?: SuiWalletConnection
  solana?: SolanaWalletConnection
  evm?: EVMWalletConnection
}
