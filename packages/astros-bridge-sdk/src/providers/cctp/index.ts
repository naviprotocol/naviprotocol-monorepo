/**
 * CCTP v2 provider: validates the quote, burns USDC on the source chain, then reports the
 * transaction to the bridge API (ENG-5775 / ENG-5781, docs/cctp-v2-sdk-plan.md §3.3–3.4).
 */
import type { BridgeSwapQuote, CctpBridgeInfo, WalletConnection } from '../../types'
import { reportCctpTransaction } from '../../cctp-api'
import {
  CCTP_MIN_FINALITY_THRESHOLDS,
  CCTP_QUOTE_MAX_AGE_MS,
  CCTP_REPORT_RETRY_DELAYS_MS,
  CctpChain,
  ZERO_BYTES32,
  getCctpChain
} from './constants'
import { getUnconfirmedBurnHash } from './errors'
import { bytes32Equals, expectedMintRecipient, isBytes32Hex, isChainUsdc } from './encoding'

export type CctpBurnParams = {
  quote: BridgeSwapQuote
  info: CctpBridgeInfo
  source: CctpChain
  fromAddress: string
  walletConnection: WalletConnection
}

export type CctpSwapResult = {
  hash: string
  /** Whether the bridge API accepted the report; the burn itself succeeded either way */
  reported: boolean
}

export function quoteExpiredError(reason: string): Error {
  return Object.assign(
    new Error(`Bridge quote is no longer executable: ${reason}. Fetch a new quote.`),
    { code: 'BRIDGE_QUOTE_EXPIRED' }
  )
}

function invalidQuote(reason: string): Error {
  return Object.assign(new Error(`Invalid CCTP quote: ${reason}`), { code: 'CCTP_INVALID_QUOTE' })
}

const UINT_RE = /^\d+$/
const HEX_RE = /^0x([0-9a-fA-F]{2})*$/
const SUI_PACKAGE_FIELDS = [
  'tokenMessengerMinter',
  'messageTransmitter',
  'stablecoinHandler',
  'tmmState',
  'mtState',
  'handlerState',
  'usdcTreasury'
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function assertShape(info: unknown): asserts info is CctpBridgeInfo {
  if (!isRecord(info)) throw invalidQuote('info_for_bridge is missing')
  const checks: [string, boolean][] = [
    ['quoteId', typeof info.quoteId === 'string' && info.quoteId !== ''],
    ['quotedAt', typeof info.quotedAt === 'number' && Number.isFinite(info.quotedAt)],
    ['amount', typeof info.amount === 'string' && UINT_RE.test(info.amount)],
    ['maxFee', typeof info.maxFee === 'string' && UINT_RE.test(info.maxFee)],
    ['srcDomain', Number.isInteger(info.srcDomain)],
    ['dstDomain', Number.isInteger(info.dstDomain)],
    [
      'minFinalityThreshold',
      Object.values(CCTP_MIN_FINALITY_THRESHOLDS).includes(info.minFinalityThreshold as never)
    ],
    ['forward', typeof info.forward === 'boolean'],
    ['claimRequired', typeof info.claimRequired === 'boolean'],
    ['hookData', typeof info.hookData === 'string' && HEX_RE.test(info.hookData)],
    ['mintRecipient', isBytes32Hex(info.mintRecipient)],
    ['destinationCaller', isBytes32Hex(info.destinationCaller)]
  ]
  const missing = checks.filter(([, ok]) => !ok).map(([field]) => field)
  if (missing.length > 0) throw invalidQuote(`bad fields: ${missing.join(', ')}`)
}

/**
 * Checks a CCTP quote before any transaction is sent. The SDK is the last guard over the
 * user's funds, so it re-derives everything that decides where the USDC goes.
 */
const USDC_DECIMALS = 6

/**
 * amount_in (decimal USDC) in base units, truncated to 6 decimals exactly like the bridge API
 * (parseUsdcAmount): toFixed with spare digits avoids exponent notation and rounding up.
 */
export function quotedUsdcUnits(amountIn: unknown): bigint | undefined {
  const value = Number(amountIn)
  if (amountIn === null || amountIn === '' || !Number.isFinite(value) || value <= 0)
    return undefined
  const match = /^(\d+)(?:\.(\d*))?$/.exec(value.toFixed(USDC_DECIMALS + 6))
  if (!match) return undefined
  const [, whole, fraction = ''] = match
  return (
    BigInt(whole) * 10n ** BigInt(USDC_DECIMALS) +
    BigInt(fraction.slice(0, USDC_DECIMALS).padEnd(USDC_DECIMALS, '0'))
  )
}

export function assertCctpQuote(quote: BridgeSwapQuote, toAddress: string, now = Date.now()) {
  const info: unknown = quote.info_for_bridge
  assertShape(info)

  const source = getCctpChain(quote.from_token?.chainId)
  const dest = getCctpChain(quote.to_token?.chainId)
  if (!source || !dest) throw invalidQuote('unsupported chain')
  if (source.chainId === dest.chainId)
    throw invalidQuote('source and destination are the same chain')
  if (!isChainUsdc(source, quote.from_token.address)) throw invalidQuote('source token is not USDC')
  if (!isChainUsdc(dest, quote.to_token.address))
    throw invalidQuote('destination token is not USDC')
  if (info.srcDomain !== source.domain || info.dstDomain !== dest.domain) {
    throw invalidQuote('domain does not match chain')
  }

  let expectedRecipient: string
  try {
    expectedRecipient = expectedMintRecipient(dest.kind, toAddress)
  } catch {
    throw invalidQuote(`toAddress is not a valid ${dest.kind} address`)
  }
  if (!bytes32Equals(info.mintRecipient, expectedRecipient)) {
    throw invalidQuote('mintRecipient does not match toAddress')
  }
  if (!bytes32Equals(info.destinationCaller, ZERO_BYTES32)) {
    throw invalidQuote('destinationCaller must be zero')
  }

  // Transfers into Sui are claimed by the bridge; everything else is forwarded by Circle
  const claimRequired = dest.kind === 'sui'
  if (info.claimRequired !== claimRequired || info.forward === claimRequired) {
    throw invalidQuote('forward / claimRequired does not match destination')
  }
  if (!info.forward && info.hookData !== '0x') throw invalidQuote('unexpected hookData')

  const amount = BigInt(info.amount)
  if (amount <= 0n) throw invalidQuote('amount must be positive')
  if (BigInt(info.maxFee) >= amount) throw invalidQuote('maxFee must be below amount')
  // The burn uses info.amount while the UI shows amount_in: they must be the same (Codex review)
  if (quotedUsdcUnits(quote.amount_in) !== amount) {
    throw invalidQuote('amount does not match amount_in')
  }

  if (source.kind === 'sui') {
    const packages: unknown = info.suiPackages
    const ok =
      isRecord(packages) &&
      SUI_PACKAGE_FIELDS.every(
        (field) => typeof packages[field] === 'string' && packages[field] !== ''
      )
    if (!ok) throw invalidQuote('suiPackages is missing')
  }

  if (now - info.quotedAt > CCTP_QUOTE_MAX_AGE_MS) {
    throw quoteExpiredError('the CCTP quote is older than 5 minutes')
  }

  return { info, source, dest }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function isClientError(error: unknown): boolean {
  const status = (error as { response?: { status?: unknown } })?.response?.status
  return typeof status === 'number' && status >= 400 && status < 500 && status !== 429
}

/**
 * Reports the burn, retrying 3 times (1s / 2s / 4s). Never throws: the burn is already on
 * chain, so a failed report must not look like a failed transfer. A 4xx (other than 429)
 * means the API refused the report, so it is not retried.
 */
export async function reportWithRetry(quoteId: string, txHash: string): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await reportCctpTransaction(quoteId, txHash)
      return true
    } catch (error) {
      const delay = CCTP_REPORT_RETRY_DELAYS_MS[attempt]
      if (delay === undefined || isClientError(error)) {
        console.warn('[astros-bridge] CCTP report failed', { quoteId, txHash, error })
        return false
      }
      await sleep(delay)
    }
  }
}

async function burn(params: CctpBurnParams): Promise<string> {
  switch (params.source.kind) {
    case 'sui':
      return (await import('./sui')).burnFromSui(params)
    case 'solana':
      return (await import('./solana')).burnFromSolana(params)
    default:
      return (await import('./evm')).burnFromEvm(params)
  }
}

export async function swap(
  quote: BridgeSwapQuote,
  fromAddress: string,
  toAddress: string,
  walletConnection: WalletConnection
): Promise<CctpSwapResult> {
  const { info, source } = assertCctpQuote(quote, toAddress)
  let hash: string
  try {
    hash = await burn({ quote, info, source, fromAddress, walletConnection })
  } catch (error) {
    // Broadcast but unconfirmed: report anyway so a burn that did land is still tracked
    const sentHash = getUnconfirmedBurnHash(error)
    if (sentHash) await reportWithRetry(info.quoteId, sentHash)
    throw error
  }
  const reported = await reportWithRetry(info.quoteId, hash)
  return { hash, reported }
}
