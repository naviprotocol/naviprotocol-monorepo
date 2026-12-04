import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CctpBridgeInfo } from '../src/types'

const eth = vi.hoisted(() => ({
  allowance: vi.fn(),
  approve: vi.fn(),
  depositForBurn: vi.fn(),
  depositForBurnWithHook: vi.fn(),
  contracts: [] as { address: string; abi: string[]; runner: unknown }[]
}))

vi.mock('ethers', () => ({
  Contract: class {
    allowance = eth.allowance
    approve = eth.approve
    depositForBurn = eth.depositForBurn
    depositForBurnWithHook = eth.depositForBurnWithHook
    constructor(address: string, abi: string[], runner: unknown) {
      eth.contracts.push({ address, abi, runner })
    }
  }
}))

const { burnFromEvm, TOKEN_MESSENGER_V2_ABI, CCTP_EVM_CONFIRMATIONS } = await import(
  '../src/providers/cctp/evm'
)
const { getCctpChain, EVM_TOKEN_MESSENGER_V2 } = await import('../src/providers/cctp/constants')
const { burnUnconfirmedError, getUnconfirmedBurnHash } = await import(
  '../src/providers/cctp/errors'
)

const FROM = '0xAbCdEf0000000000000000000000000000000001'
const MINT_RECIPIENT = `0x${'0'.repeat(24)}${'1'.repeat(40)}`
const HOOK = '0x636374702d666f72776172640000000000000000000000000000000000000000'
const ZERO = `0x${'0'.repeat(64)}`
const base = getCctpChain(8453)!

const info = (overrides: Partial<CctpBridgeInfo> = {}): CctpBridgeInfo => ({
  quoteId: 'q',
  quotedAt: 0,
  mode: 'fast',
  supportedModes: [],
  srcDomain: 6,
  dstDomain: 3,
  amount: '100000000',
  maxFee: '65143',
  minFinalityThreshold: 1000,
  forward: true,
  claimRequired: false,
  hookData: HOOK,
  mintRecipient: MINT_RECIPIENT,
  destinationCaller: ZERO,
  ...overrides
})

const receiptTx = (hash: string, status: number | null = 1) => ({
  hash,
  wait: vi.fn(async () => ({ status }))
})

function wallet(
  opts: { chainId?: bigint; address?: string; overrides?: unknown; noProvider?: boolean } = {}
) {
  const signer = {
    provider: opts.noProvider
      ? null
      : { getNetwork: vi.fn(async () => ({ chainId: opts.chainId ?? 8453n })) },
    getAddress: vi.fn(async () => opts.address ?? FROM.toLowerCase())
  }
  return {
    evm: {
      signer,
      overrides: opts.overrides,
      waitForTransaction: vi.fn(async () => undefined)
    }
  }
}

const params = (walletConnection: ReturnType<typeof wallet> | object, i = info()) =>
  ({ quote: {} as never, info: i, source: base, fromAddress: FROM, walletConnection }) as never

beforeEach(() => {
  vi.clearAllMocks()
  eth.contracts.length = 0
  eth.allowance.mockResolvedValue(100_000_000n)
  eth.depositForBurnWithHook.mockResolvedValue(receiptTx('0xburn'))
  eth.depositForBurn.mockResolvedValue(receiptTx('0xburn'))
})

describe('burnFromEvm', () => {
  it('burns with hook when allowance suffices, then waits 1 confirmation', async () => {
    const w = wallet()
    await expect(burnFromEvm(params(w))).resolves.toBe('0xburn')

    expect(eth.approve).not.toHaveBeenCalled()
    expect(eth.allowance).toHaveBeenCalledWith(FROM, EVM_TOKEN_MESSENGER_V2)
    expect(eth.contracts[0]).toMatchObject({ address: base.usdc, runner: w.evm.signer })
    expect(eth.contracts[1]).toMatchObject({
      address: EVM_TOKEN_MESSENGER_V2,
      abi: TOKEN_MESSENGER_V2_ABI,
      runner: w.evm.signer
    })
    expect(eth.depositForBurnWithHook).toHaveBeenCalledWith(
      100_000_000n,
      3,
      MINT_RECIPIENT,
      base.usdc,
      ZERO,
      65143n,
      1000,
      HOOK,
      {}
    )
    expect(eth.depositForBurn).not.toHaveBeenCalled()
    expect(w.evm.waitForTransaction).toHaveBeenCalledWith({
      hash: '0xburn',
      confirmations: CCTP_EVM_CONFIRMATIONS
    })
    expect(CCTP_EVM_CONFIRMATIONS).toBe(1)
  })

  it('uses depositForBurn when there is no hook data, passing overrides through', async () => {
    const overrides = { gasLimit: 300000n }
    await burnFromEvm(
      params(wallet({ overrides }), info({ hookData: '0x', minFinalityThreshold: 2000 }))
    )
    expect(eth.depositForBurn).toHaveBeenCalledWith(
      100_000_000n,
      3,
      MINT_RECIPIENT,
      base.usdc,
      ZERO,
      65143n,
      2000,
      overrides
    )
    expect(eth.depositForBurnWithHook).not.toHaveBeenCalled()
  })

  it('approves the exact amount when allowance is short', async () => {
    eth.allowance.mockResolvedValueOnce(99_999_999n)
    const approveTx = receiptTx('0xapprove')
    eth.approve.mockResolvedValueOnce(approveTx)
    await burnFromEvm(params(wallet()))
    expect(eth.approve).toHaveBeenCalledWith(EVM_TOKEN_MESSENGER_V2, 100_000_000n)
    expect(approveTx.wait).toHaveBeenCalledWith(1)
    expect(eth.depositForBurnWithHook).toHaveBeenCalled()
  })

  it.each([
    ['reverts', receiptTx('0xapprove', 0), 'USDC approve failed: transaction reverted'],
    [
      'has no receipt',
      { hash: '0xa', wait: vi.fn(async () => null) },
      'USDC approve failed: transaction reverted'
    ],
    [
      'wait throws',
      { hash: '0xa', wait: vi.fn(async () => Promise.reject(new Error('CALL_EXCEPTION'))) },
      'USDC approve failed: CALL_EXCEPTION'
    ],
    [
      'wait throws a non-error',
      { hash: '0xa', wait: vi.fn(async () => Promise.reject('boom')) },
      'USDC approve failed: boom'
    ]
  ])('stops before burning when approve %s', async (_, approveTx, message) => {
    eth.allowance.mockResolvedValueOnce(0n)
    eth.approve.mockResolvedValueOnce(approveTx)
    await expect(burnFromEvm(params(wallet()))).rejects.toThrow(message)
    expect(eth.depositForBurnWithHook).not.toHaveBeenCalled()
  })

  it('requires an EVM connection, a signer and a provider', async () => {
    await expect(burnFromEvm(params({}))).rejects.toThrow('EVM wallet connection not found')
    await expect(burnFromEvm(params({ evm: { signer: null } }))).rejects.toThrow(
      'EVM signer not found'
    )
    await expect(burnFromEvm(params(wallet({ noProvider: true })))).rejects.toThrow(
      'EVM signer has no provider'
    )
    expect(eth.contracts).toHaveLength(0)
  })

  it('refuses a signer on another chain', async () => {
    await expect(burnFromEvm(params(wallet({ chainId: 1n })))).rejects.toThrow(
      'EVM signer is on chain 1, but the quote burns on chain 8453'
    )
    expect(eth.contracts).toHaveLength(0)
  })

  it('refuses a signer that is not fromAddress', async () => {
    await expect(
      burnFromEvm(params(wallet({ address: '0x0000000000000000000000000000000000000002' })))
    ).rejects.toThrow('does not match fromAddress')
    expect(eth.contracts).toHaveLength(0)
  })

  it.each([
    ['the wallet wait fails', 'wallet', 'timeout'],
    ['the burn reverts', 'revert', 'transaction reverted'],
    ['the receipt wait throws', 'throw', 'CALL_EXCEPTION']
  ])('throws CCTP_BURN_UNCONFIRMED with the hash when %s', async (_, mode, message) => {
    const w = wallet()
    if (mode === 'wallet') w.evm.waitForTransaction.mockRejectedValueOnce(new Error('timeout'))
    if (mode === 'revert') eth.depositForBurnWithHook.mockResolvedValueOnce(receiptTx('0xburn', 0))
    if (mode === 'throw')
      eth.depositForBurnWithHook.mockResolvedValueOnce({
        hash: '0xburn',
        wait: vi.fn(async () => Promise.reject(new Error('CALL_EXCEPTION')))
      })
    const error = await burnFromEvm(params(w)).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_UNCONFIRMED', txHash: '0xburn' })
    expect(error.message).toContain(message)
    expect(getUnconfirmedBurnHash(error)).toBe('0xburn')
  })

  it('throws the wallet error as is when the burn is never sent', async () => {
    eth.depositForBurnWithHook.mockRejectedValueOnce(new Error('user rejected'))
    const error = await burnFromEvm(params(wallet())).catch((e) => e)
    expect(error.message).toBe('user rejected')
    expect(getUnconfirmedBurnHash(error)).toBeUndefined()
  })
})

describe('getUnconfirmedBurnHash', () => {
  it('only reads CCTP_BURN_UNCONFIRMED errors with a string hash', () => {
    expect(getUnconfirmedBurnHash(undefined)).toBeUndefined()
    expect(getUnconfirmedBurnHash({ code: 'X', txHash: '0x1' })).toBeUndefined()
    expect(getUnconfirmedBurnHash({ code: 'CCTP_BURN_UNCONFIRMED', txHash: 1 })).toBeUndefined()
    expect(getUnconfirmedBurnHash({ code: 'CCTP_BURN_UNCONFIRMED', txHash: '0x1' })).toBe('0x1')
  })

  it('burnUnconfirmedError handles non-error causes', () => {
    expect(burnUnconfirmedError('0x1', undefined).message).toBe(
      'CCTP burn 0x1 was sent but not confirmed: undefined'
    )
    expect(burnUnconfirmedError('0x1', 'x')).toMatchObject({ cause: 'x', txHash: '0x1' })
  })
})
