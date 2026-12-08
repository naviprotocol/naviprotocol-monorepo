import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BridgeSwapQuote, CctpBridgeInfo, Token } from '../src/types'

const reportCctpTransaction = vi.fn()
vi.mock('../src/cctp-api', () => ({ reportCctpTransaction }))

const burnFromEvm = vi.fn(async () => '0xevmhash')
const burnFromSolana = vi.fn(async () => 'solsig')
const burnFromSui = vi.fn(async () => 'suidigest')
vi.mock('../src/providers/cctp/evm', () => ({ burnFromEvm }))
vi.mock('../src/providers/cctp/solana', () => ({ burnFromSolana }))
vi.mock('../src/providers/cctp/sui', () => ({ burnFromSui }))

const { assertCctpQuote, quotedUsdcUnits, reportWithRetry, swap, quoteExpiredError } = await import(
  '../src/providers/cctp'
)
const { solanaPublicKeyToBytes32 } = await import('../src/providers/cctp/encoding')

const ETH_USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const SUI_USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'
const EVM_TO = '0x1111111111111111111111111111111111111111'
const SUI_TO = `0x${'22'.repeat(32)}`
const SOL_TO = '5d5pwhs2RMHFLJ2e8ZBpxFqB33jCDn5h3w1jvhqqehjV'
const SOL_TO_ATA = '4ctiVRAhfE9cpDw8UJogzYKccjUD1qgxahVs4kvhjsJ4'
const FORWARD_HOOK = '0x636374702d666f72776172640000000000000000000000000000000000000000'
const ZERO = `0x${'0'.repeat(64)}`
const NOW = 1_800_000_000_000

const token = (chainId: number, address: string): Token => ({
  address,
  chainId,
  decimals: 6,
  logoURI: '',
  name: 'USDC',
  chainName: '',
  symbol: 'USDC',
  isSuggest: false,
  isVerify: true,
  category: []
})

const SUI_PACKAGES = {
  tokenMessengerMinter: '0x1',
  messageTransmitter: '0x2',
  stablecoinHandler: '0x3',
  tmmState: '0x4',
  mtState: '0x5',
  handlerState: '0x6',
  usdcTreasury: '0x7'
}

type Lane = 'eth->base' | 'eth->sol' | 'eth->sui' | 'sui->base' | 'sol->base'

function quote(lane: Lane = 'eth->base', info: Partial<CctpBridgeInfo> = {}): BridgeSwapQuote {
  const lanes = {
    'eth->base': [token(1, ETH_USDC), token(8453, BASE_USDC), 0, 6],
    'eth->sol': [token(1, ETH_USDC), token(0, SOL_USDC), 0, 5],
    'eth->sui': [token(1, ETH_USDC), token(1999, SUI_USDC), 0, 8],
    'sui->base': [token(1999, SUI_USDC), token(8453, BASE_USDC), 8, 6],
    'sol->base': [token(0, SOL_USDC), token(8453, BASE_USDC), 5, 6]
  } as const
  const [from, to, srcDomain, dstDomain] = lanes[lane]
  const intoSui = lane === 'eth->sui'
  const mintRecipient =
    lane === 'eth->sol'
      ? solanaPublicKeyToBytes32(SOL_TO_ATA)
      : intoSui
        ? SUI_TO
        : `0x${'0'.repeat(24)}${EVM_TO.slice(2)}`
  return {
    provider: 'CCTP',
    amount_in: '100',
    amount_out: '99.9',
    slippage_bps: 0,
    min_amount_out: '99.8',
    from_token: from,
    to_token: to,
    total_fee: '0.1',
    spend_duration: 30,
    path: [],
    info_for_bridge: {
      quoteId: 'q-1',
      quotedAt: NOW,
      mode: 'fast',
      supportedModes: [],
      srcDomain,
      dstDomain,
      amount: '100000000',
      maxFee: '65143',
      minFinalityThreshold: 1000,
      forward: !intoSui,
      claimRequired: intoSui,
      hookData: intoSui ? '0x' : FORWARD_HOOK,
      mintRecipient,
      destinationCaller: ZERO,
      ...(lane === 'sui->base' ? { suiPackages: SUI_PACKAGES } : {}),
      ...info
    } satisfies CctpBridgeInfo
  }
}

const recipientFor = (lane: Lane) =>
  lane === 'eth->sol' ? SOL_TO : lane === 'eth->sui' ? SUI_TO : EVM_TO

function expectInvalid(q: BridgeSwapQuote, toAddress: string, message: string) {
  expect(() => assertCctpQuote(q, toAddress, NOW)).toThrow(message)
  try {
    assertCctpQuote(q, toAddress, NOW)
  } catch (error) {
    expect((error as { code?: string }).code).toBe('CCTP_INVALID_QUOTE')
  }
}

describe('assertCctpQuote', () => {
  it.each(['eth->base', 'eth->sol', 'eth->sui', 'sui->base', 'sol->base'] as Lane[])(
    'accepts a valid %s quote',
    (lane) => {
      const { info, source, dest } = assertCctpQuote(quote(lane), recipientFor(lane), NOW)
      expect(info.quoteId).toBe('q-1')
      expect(source.chainId).toBe(quote(lane).from_token.chainId)
      expect(dest.chainId).toBe(quote(lane).to_token.chainId)
    }
  )

  it('accepts mixed-case recipients matching a lowercase mintRecipient', () => {
    expect(() =>
      assertCctpQuote(
        quote(),
        '0x1111111111111111111111111111111111111111'.toUpperCase().replace('0X', '0x'),
        NOW
      )
    ).not.toThrow()
  })

  it('requires info_for_bridge', () => {
    expectInvalid({ ...quote(), info_for_bridge: undefined }, EVM_TO, 'info_for_bridge is missing')
    expectInvalid({ ...quote(), info_for_bridge: null }, EVM_TO, 'info_for_bridge is missing')
  })

  it.each([
    ['quoteId', { quoteId: '' }],
    ['quotedAt', { quotedAt: Number.NaN }],
    ['amount', { amount: '1.5' }],
    ['maxFee', { maxFee: -1 as unknown as string }],
    ['srcDomain', { srcDomain: 0.5 }],
    ['dstDomain', { dstDomain: undefined as unknown as number }],
    ['minFinalityThreshold', { minFinalityThreshold: 1500 as 1000 }],
    ['forward', { forward: 'yes' as unknown as boolean }],
    ['claimRequired', { claimRequired: undefined as unknown as boolean }],
    ['hookData', { hookData: '0x1' }],
    ['mintRecipient', { mintRecipient: '0x12' }],
    ['destinationCaller', { destinationCaller: '' }]
  ])('rejects a bad %s', (field, info) => {
    expectInvalid(quote('eth->base', info), EVM_TO, `bad fields: ${field}`)
  })

  it('lists every bad field', () => {
    expectInvalid(
      quote('eth->base', { quoteId: '', amount: 'x' }),
      EVM_TO,
      'bad fields: quoteId, amount'
    )
  })

  it('rejects unsupported or identical chains', () => {
    expectInvalid({ ...quote(), from_token: token(56, ETH_USDC) }, EVM_TO, 'unsupported chain')
    expectInvalid(
      { ...quote(), to_token: undefined as unknown as Token },
      EVM_TO,
      'unsupported chain'
    )
    expectInvalid(
      { ...quote('eth->base', { dstDomain: 0 }), to_token: token(1, ETH_USDC) },
      EVM_TO,
      'same chain'
    )
  })

  it('rejects non-USDC tokens', () => {
    expectInvalid(
      { ...quote(), from_token: token(1, BASE_USDC) },
      EVM_TO,
      'source token is not USDC'
    )
    expectInvalid(
      { ...quote(), to_token: token(8453, ETH_USDC) },
      EVM_TO,
      'destination token is not USDC'
    )
  })

  it('rejects domains that do not match the chains', () => {
    expectInvalid(quote('eth->base', { srcDomain: 3 }), EVM_TO, 'domain does not match chain')
    expectInvalid(quote('eth->base', { dstDomain: 7 }), EVM_TO, 'domain does not match chain')
  })

  it('rejects a toAddress that is not an address of the destination chain', () => {
    expectInvalid(quote(), SOL_TO, 'toAddress is not a valid evm address')
    expectInvalid(quote('eth->sol'), EVM_TO, 'toAddress is not a valid solana address')
    expectInvalid(quote('eth->sui'), '', 'toAddress is not a valid sui address')
  })

  it('rejects a mintRecipient that does not belong to toAddress', () => {
    expectInvalid(
      quote(),
      '0x2222222222222222222222222222222222222222',
      'mintRecipient does not match toAddress'
    )
    // Solana: the wallet itself instead of its USDC ATA
    expectInvalid(
      quote('eth->sol', { mintRecipient: solanaPublicKeyToBytes32(SOL_TO) }),
      SOL_TO,
      'mintRecipient does not match toAddress'
    )
  })

  it('requires a zero destinationCaller', () => {
    expectInvalid(
      quote('eth->base', { destinationCaller: `0x${'0'.repeat(63)}1` }),
      EVM_TO,
      'destinationCaller must be zero'
    )
  })

  it('requires forward / claimRequired to match the destination', () => {
    expectInvalid(quote('eth->base', { forward: false }), EVM_TO, 'forward / claimRequired')
    expectInvalid(quote('eth->base', { claimRequired: true }), EVM_TO, 'forward / claimRequired')
    expectInvalid(quote('eth->sui', { forward: true }), SUI_TO, 'forward / claimRequired')
    expectInvalid(quote('eth->sui', { claimRequired: false }), SUI_TO, 'forward / claimRequired')
  })

  it('rejects hookData when not forwarding', () => {
    expectInvalid(quote('eth->sui', { hookData: FORWARD_HOOK }), SUI_TO, 'unexpected hookData')
  })

  it('requires a positive amount and maxFee below it', () => {
    expectInvalid(quote('eth->base', { amount: '0' }), EVM_TO, 'amount must be positive')
    expectInvalid(
      quote('eth->base', { maxFee: '100000000' }),
      EVM_TO,
      'maxFee must be below amount'
    )
    expect(() =>
      assertCctpQuote(quote('eth->base', { maxFee: '99999999' }), EVM_TO, NOW)
    ).not.toThrow()
  })

  it('amount_in must equal info.amount (Codex review)', () => {
    const withAmountIn = (amountIn: unknown) =>
      ({ ...quote('eth->base'), amount_in: amountIn }) as BridgeSwapQuote
    expectInvalid(withAmountIn('99'), EVM_TO, 'amount does not match amount_in')
    expectInvalid(withAmountIn('100.000001'), EVM_TO, 'amount does not match amount_in')
    expectInvalid(withAmountIn(undefined), EVM_TO, 'amount does not match amount_in')
    expectInvalid(withAmountIn('abc'), EVM_TO, 'amount does not match amount_in')
    // the API sends a number; extra digits beyond 6 decimals are truncated like the API does
    expect(() => assertCctpQuote(withAmountIn(100), EVM_TO, NOW)).not.toThrow()
    expect(() => assertCctpQuote(withAmountIn('100.0000009'), EVM_TO, NOW)).not.toThrow()
  })

  it('quotedUsdcUnits: decimal USDC to base units, truncating past 6 decimals', () => {
    expect(quotedUsdcUnits('1.23')).toBe(1_230_000n)
    expect(quotedUsdcUnits(0.29)).toBe(290_000n)
    expect(quotedUsdcUnits(1e-7)).toBe(0n)
    expect(quotedUsdcUnits(1e21)).toBeUndefined()
    expect(quotedUsdcUnits(0)).toBeUndefined()
    expect(quotedUsdcUnits(-1)).toBeUndefined()
    expect(quotedUsdcUnits('')).toBeUndefined()
    expect(quotedUsdcUnits(null)).toBeUndefined()
    expect(quotedUsdcUnits(Number.NaN)).toBeUndefined()
  })

  it('requires every Sui package id when the source is Sui', () => {
    expectInvalid(quote('sui->base', { suiPackages: undefined }), EVM_TO, 'suiPackages is missing')
    expectInvalid(
      quote('sui->base', { suiPackages: { ...SUI_PACKAGES, usdcTreasury: '' } }),
      EVM_TO,
      'suiPackages is missing'
    )
  })

  it('refuses quotes older than 5 minutes with BRIDGE_QUOTE_EXPIRED', () => {
    expect(() => assertCctpQuote(quote(), EVM_TO, NOW + 5 * 60 * 1000)).not.toThrow()
    let error: unknown
    try {
      assertCctpQuote(quote(), EVM_TO, NOW + 5 * 60 * 1000 + 1)
    } catch (e) {
      error = e
    }
    expect(error).toMatchObject({ code: 'BRIDGE_QUOTE_EXPIRED' })
    expect((error as Error).message).toContain('Fetch a new quote')
  })

  it('defaults "now" to the current time', () => {
    vi.useFakeTimers({ now: NOW + 10 * 60 * 1000 })
    expect(() => assertCctpQuote(quote(), EVM_TO)).toThrow('older than 5 minutes')
    vi.useRealTimers()
  })

  it('quoteExpiredError carries the code', () => {
    expect(quoteExpiredError('x')).toMatchObject({ code: 'BRIDGE_QUOTE_EXPIRED' })
  })
})

describe('reportWithRetry', () => {
  let warn: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    vi.useFakeTimers()
    reportCctpTransaction.mockReset()
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    vi.useRealTimers()
    warn.mockRestore()
  })

  it('reports once on success', async () => {
    reportCctpTransaction.mockResolvedValueOnce(undefined)
    await expect(reportWithRetry('q', 'h')).resolves.toBe(true)
    expect(reportCctpTransaction).toHaveBeenCalledWith('q', 'h')
    expect(reportCctpTransaction).toHaveBeenCalledTimes(1)
  })

  it('retries after 1s, 2s and 4s, then succeeds', async () => {
    reportCctpTransaction
      .mockRejectedValueOnce(new Error('network'))
      .mockRejectedValueOnce(Object.assign(new Error('5xx'), { response: { status: 502 } }))
      .mockRejectedValueOnce(Object.assign(new Error('429'), { response: { status: 429 } }))
      .mockResolvedValueOnce(undefined)
    const pending = reportWithRetry('q', 'h')
    await vi.advanceTimersByTimeAsync(999)
    expect(reportCctpTransaction).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(reportCctpTransaction).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(2000)
    expect(reportCctpTransaction).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(4000)
    await expect(pending).resolves.toBe(true)
    expect(reportCctpTransaction).toHaveBeenCalledTimes(4)
  })

  it('gives up after 3 retries without throwing', async () => {
    reportCctpTransaction.mockRejectedValue(new Error('down'))
    const pending = reportWithRetry('q', 'h')
    await vi.advanceTimersByTimeAsync(7000)
    await expect(pending).resolves.toBe(false)
    expect(reportCctpTransaction).toHaveBeenCalledTimes(4)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('does not retry a 4xx refusal', async () => {
    reportCctpTransaction.mockRejectedValueOnce(
      Object.assign(new Error('409'), { response: { status: 409 } })
    )
    await expect(reportWithRetry('q', 'h')).resolves.toBe(false)
    expect(reportCctpTransaction).toHaveBeenCalledTimes(1)
  })

  it('retries when the error has no status', async () => {
    reportCctpTransaction.mockRejectedValueOnce(undefined).mockResolvedValueOnce(undefined)
    const pending = reportWithRetry('q', 'h')
    await vi.advanceTimersByTimeAsync(1000)
    await expect(pending).resolves.toBe(true)
  })
})

describe('swap', () => {
  const wallet = {}

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW })
    vi.clearAllMocks()
    reportCctpTransaction.mockResolvedValue(undefined)
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    ['eth->base', burnFromEvm, '0xevmhash'],
    ['sol->base', burnFromSolana, 'solsig'],
    ['sui->base', burnFromSui, 'suidigest']
  ] as const)('dispatches %s by source chain and reports the hash', async (lane, burner, hash) => {
    const q = quote(lane)
    const result = await swap(q, 'from', recipientFor(lane), wallet)
    expect(result).toEqual({ hash, reported: true })
    expect(burner).toHaveBeenCalledTimes(1)
    expect(burner).toHaveBeenCalledWith(
      expect.objectContaining({
        quote: q,
        info: q.info_for_bridge,
        fromAddress: 'from',
        walletConnection: wallet,
        source: expect.objectContaining({ chainId: q.from_token.chainId })
      })
    )
    expect(reportCctpTransaction).toHaveBeenCalledWith('q-1', hash)
    for (const other of [burnFromEvm, burnFromSolana, burnFromSui].filter((b) => b !== burner)) {
      expect(other).not.toHaveBeenCalled()
    }
  })

  it('does not burn when validation fails', async () => {
    await expect(swap(quote(), 'from', SOL_TO, wallet)).rejects.toThrow('Invalid CCTP quote')
    expect(burnFromEvm).not.toHaveBeenCalled()
    expect(reportCctpTransaction).not.toHaveBeenCalled()
  })

  it('does not report when the burn fails', async () => {
    burnFromEvm.mockRejectedValueOnce(new Error('user rejected'))
    await expect(swap(quote(), 'from', EVM_TO, wallet)).rejects.toThrow('user rejected')
    expect(reportCctpTransaction).not.toHaveBeenCalled()
  })

  it('still reports a burn that was sent but not confirmed, then rethrows', async () => {
    const error = Object.assign(new Error('not confirmed'), {
      code: 'CCTP_BURN_UNCONFIRMED',
      txHash: '0xsent'
    })
    burnFromEvm.mockRejectedValueOnce(error)
    await expect(swap(quote(), 'from', EVM_TO, wallet)).rejects.toBe(error)
    expect(reportCctpTransaction).toHaveBeenCalledWith('q-1', '0xsent')
  })

  it('returns reported: false instead of throwing when reporting fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    reportCctpTransaction.mockRejectedValue(
      Object.assign(new Error('400'), { response: { status: 400 } })
    )
    await expect(swap(quote(), 'from', EVM_TO, wallet)).resolves.toEqual({
      hash: '0xevmhash',
      reported: false
    })
    warn.mockRestore()
  })
})
