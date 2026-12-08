import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CctpBridgeInfo } from '../src/types'
const pending = vi.hoisted(() => ({ registerPendingBurn: vi.fn(async () => true) }))
vi.mock('../src/providers/cctp/pending', () => pending)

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

const {
  burnFromEvm,
  waitForBurn,
  withReplacementDetection,
  TOKEN_MESSENGER_V2_ABI,
  CCTP_EVM_CONFIRMATIONS,
  CCTP_EVM_BURN_WAIT_TIMEOUT_MS
} = await import('../src/providers/cctp/evm')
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
  opts: {
    chainId?: bigint
    address?: string
    overrides?: unknown
    noProvider?: boolean
    blockNumber?: () => Promise<number>
  } = {}
) {
  const signer = {
    provider: opts.noProvider
      ? null
      : {
          getNetwork: vi.fn(async () => ({ chainId: opts.chainId ?? 8453n })),
          getBlockNumber: opts.blockNumber ?? vi.fn(async () => 100)
        },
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
  it('registers { quoteId, sender, startBlock } before the wallet prompt (code review P1-3)', async () => {
    await burnFromEvm(params(wallet()))
    expect(pending.registerPendingBurn).toHaveBeenCalledWith({
      quoteId: 'q',
      sender: FROM,
      startBlock: 100
    })
    expect(pending.registerPendingBurn.mock.invocationCallOrder[0]).toBeLessThan(
      eth.depositForBurnWithHook.mock.invocationCallOrder[0]
    )
  })

  it('does not register without a start block, and still burns', async () => {
    const w = wallet({ blockNumber: vi.fn(async () => Promise.reject(new Error('rpc down'))) })
    await expect(burnFromEvm(params(w))).resolves.toBe('0xburn')
    expect(pending.registerPendingBurn).not.toHaveBeenCalled()
  })

  it('a failed registration does not block the burn', async () => {
    pending.registerPendingBurn.mockResolvedValueOnce(false)
    await expect(burnFromEvm(params(wallet()))).resolves.toBe('0xburn')
  })

  it('does not register when the approve fails (nothing is sent)', async () => {
    eth.allowance.mockResolvedValue(0n)
    eth.approve.mockRejectedValue(new Error('user rejected'))
    await expect(burnFromEvm(params(wallet()))).rejects.toThrow()
    expect(pending.registerPendingBurn).not.toHaveBeenCalled()
  })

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
    // 不再依赖钱包的 waitForTransaction（只认原哈希，加速后会一直等），改用交易对象的 wait(1)
    expect(w.evm.waitForTransaction).not.toHaveBeenCalled()
    const burnTx = await eth.depositForBurnWithHook.mock.results[0].value
    expect(burnTx.wait).toHaveBeenCalledWith(CCTP_EVM_CONFIRMATIONS, CCTP_EVM_BURN_WAIT_TIMEOUT_MS)
    expect(CCTP_EVM_CONFIRMATIONS).toBe(1)
    expect(CCTP_EVM_BURN_WAIT_TIMEOUT_MS).toBe(600_000)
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
    ['there is no receipt', 'null', 'no receipt'],
    ['the receipt wait throws', 'throw', 'CALL_EXCEPTION']
  ])('throws CCTP_BURN_UNCONFIRMED with the hash when %s', async (_, mode, message) => {
    const w = wallet()
    if (mode === 'null')
      eth.depositForBurnWithHook.mockResolvedValueOnce({
        hash: '0xburn',
        wait: vi.fn(async () => null)
      })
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

  it('a mined burn that reverted is a plain CCTP_BURN_REVERTED error without a hash to track', async () => {
    eth.depositForBurnWithHook.mockResolvedValueOnce(receiptTx('0xburn', 0))
    const error = await burnFromEvm(params(wallet())).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_REVERTED' })
    expect(error.message).toContain('0xburn reverted')
    expect(getUnconfirmedBurnHash(error)).toBeUndefined()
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

describe('waitForBurn (code review P1-2: sped-up burns)', () => {
  const replaced = (extra: Record<string, unknown>) =>
    Object.assign(new Error('transaction was replaced'), { code: 'TRANSACTION_REPLACED', ...extra })
  const tx = (wait: () => Promise<unknown>) => ({ hash: '0xorig', wait: vi.fn(wait) })

  it('returns the original hash when it is mined successfully', async () => {
    await expect(waitForBurn(tx(async () => ({ status: 1 })))).resolves.toBe('0xorig')
  })

  it('returns the replacement hash when the user sped the burn up (repriced) and it succeeded', async () => {
    const t = tx(async () => {
      throw replaced({
        reason: 'repriced',
        cancelled: false,
        hash: '0xnew',
        receipt: { hash: '0xnew', status: 1 }
      })
    })
    await expect(waitForBurn(t)).resolves.toBe('0xnew')
  })

  it('falls back to error.hash when the replacement receipt has no hash', async () => {
    const t = tx(async () => {
      throw replaced({
        reason: 'repriced',
        cancelled: false,
        hash: '0xnew',
        receipt: { status: 1 }
      })
    })
    await expect(waitForBurn(t)).resolves.toBe('0xnew')
  })

  it('a sped-up burn whose replacement was mined and reverted is CCTP_BURN_REVERTED', async () => {
    const t = tx(async () => {
      throw replaced({
        reason: 'repriced',
        cancelled: false,
        hash: '0xnew',
        receipt: { hash: '0xnew', status: 0 }
      })
    })
    const error = await waitForBurn(t).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_REVERTED' })
    expect(error.message).toContain('0xnew')
    expect(getUnconfirmedBurnHash(error)).toBeUndefined()
  })

  it('a reverted speed-up without a hash names the original', async () => {
    const t = tx(async () => {
      throw replaced({ reason: 'repriced', cancelled: false, receipt: { status: 0 } })
    })
    const error = await waitForBurn(t).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_REVERTED' })
    expect(error.message).toContain('0xorig')
  })

  it('CALL_EXCEPTION with a reverted receipt is CCTP_BURN_REVERTED (code review P2)', async () => {
    const cause = Object.assign(new Error('transaction execution reverted'), {
      code: 'CALL_EXCEPTION',
      receipt: { status: 0 }
    })
    const error = await waitForBurn(
      tx(async () => {
        throw cause
      })
    ).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_REVERTED', cause })
  })

  it('CALL_EXCEPTION without a receipt stays unconfirmed', async () => {
    const error = await waitForBurn(
      tx(async () => {
        throw Object.assign(new Error('x'), { code: 'CALL_EXCEPTION' })
      })
    ).catch((e) => e)
    expect(getUnconfirmedBurnHash(error)).toBe('0xorig')
  })

  it('passes the timeout to wait() so ethers stops scanning', async () => {
    const t = tx(async () => ({ status: 1 }))
    await waitForBurn(t, 1234)
    expect(t.wait).toHaveBeenCalledWith(CCTP_EVM_CONFIRMATIONS, 1234)
  })

  it('a sped-up burn without any replacement hash keeps the original hash', async () => {
    const t = tx(async () => {
      throw replaced({ reason: 'repriced', cancelled: false, receipt: null })
    })
    expect(getUnconfirmedBurnHash(await waitForBurn(t).catch((e) => e))).toBe('0xorig')
  })

  it.each(['cancelled', 'replaced'])(
    '%s in the wallet: nothing burned, plain CCTP_BURN_REPLACED error without a hash',
    async (reason) => {
      const t = tx(async () => {
        throw replaced({
          reason,
          cancelled: true,
          hash: '0xother',
          receipt: { hash: '0xother', status: 1 }
        })
      })
      const error = await waitForBurn(t).catch((e) => e)
      expect(error).toMatchObject({ code: 'CCTP_BURN_REPLACED' })
      expect(error.message).toContain(reason)
      expect(getUnconfirmedBurnHash(error)).toBeUndefined()
    }
  )

  it('repriced but flagged cancelled is treated as not burned', async () => {
    const t = tx(async () => {
      throw replaced({
        reason: 'repriced',
        cancelled: true,
        hash: '0xnew',
        receipt: { hash: '0xnew', status: 1 }
      })
    })
    expect(await waitForBurn(t).catch((e) => e)).toMatchObject({ code: 'CCTP_BURN_REPLACED' })
  })

  it('times out as CCTP_BURN_UNCONFIRMED with the original hash instead of waiting forever', async () => {
    vi.useFakeTimers()
    try {
      const pending = waitForBurn(
        tx(() => new Promise(() => undefined)),
        1000
      ).catch((e) => e)
      await vi.advanceTimersByTimeAsync(1000)
      const error = await pending
      expect(getUnconfirmedBurnHash(error)).toBe('0xorig')
      expect(error.message).toContain('timed out after 1000 ms')
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears the timeout once the receipt arrives', async () => {
    vi.useFakeTimers()
    try {
      await expect(
        waitForBurn(
          tx(async () => ({ status: 1 })),
          1000
        )
      ).resolves.toBe('0xorig')
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('withReplacementDetection (code review re-check P1)', () => {
  const armed = { hash: '0xarmed', wait: vi.fn() }
  const base = () => ({ hash: '0xb', wait: vi.fn(), replaceableTransaction: vi.fn(() => armed) })

  it('re-arms ethers replacement detection from the given block', () => {
    const t = base()
    expect(withReplacementDetection(t, 42)).toBe(armed)
    expect(t.replaceableTransaction).toHaveBeenCalledWith(42)
  })
  it('allows block 0', () => {
    const t = base()
    expect(withReplacementDetection(t, 0)).toBe(armed)
  })
  it.each([
    ['no block', null],
    ['a negative block', -1]
  ])('leaves the response alone with %s', (_, block) => {
    const t = base()
    expect(withReplacementDetection(t, block)).toBe(t)
    expect(t.replaceableTransaction).not.toHaveBeenCalled()
  })
  it('leaves a response without replaceableTransaction alone', () => {
    const t = { hash: '0xb', wait: vi.fn() }
    expect(withReplacementDetection(t, 5)).toBe(t)
  })
})

describe('burnFromEvm replacement detection', () => {
  it('reads the block before sending and waits on the re-armed response', async () => {
    const order: string[] = []
    const armedWait = vi.fn(async () => ({ status: 1 }))
    const replaceableTransaction = vi.fn(() => ({ hash: '0xburn', wait: armedWait }))
    eth.depositForBurnWithHook.mockImplementation(async () => {
      order.push('send')
      return { hash: '0xburn', wait: vi.fn(), replaceableTransaction }
    })
    const w = wallet({
      blockNumber: vi.fn(async () => {
        order.push('block')
        return 77
      })
    })
    await expect(burnFromEvm(params(w))).resolves.toBe('0xburn')
    expect(order).toEqual(['block', 'send'])
    expect(replaceableTransaction).toHaveBeenCalledWith(77)
    expect(armedWait).toHaveBeenCalled()
  })

  it('still burns when the block number cannot be read (no replacement detection)', async () => {
    const replaceableTransaction = vi.fn()
    const plainWait = vi.fn(async () => ({ status: 1 }))
    eth.depositForBurnWithHook.mockResolvedValue({
      hash: '0xburn',
      wait: plainWait,
      replaceableTransaction
    })
    const w = wallet({ blockNumber: vi.fn(async () => Promise.reject(new Error('rpc down'))) })
    await expect(burnFromEvm(params(w))).resolves.toBe('0xburn')
    expect(replaceableTransaction).not.toHaveBeenCalled()
    expect(plainWait).toHaveBeenCalled()
  })
})
