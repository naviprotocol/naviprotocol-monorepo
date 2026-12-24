import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const pending = vi.hoisted(() => ({ registerPendingBurn: vi.fn(async () => true) }))
vi.mock('../src/providers/cctp/pending', () => pending)
import { MLDSA65Keypair } from '@mysten/sui/keypairs/mldsa65'
import { Transaction, TransactionDataBuilder } from '@mysten/sui/transactions'
import { SUI_DENY_LIST_OBJECT_ID, toBase64 } from '@mysten/sui/utils'
import { verifyTransactionSignature } from '@mysten/sui/verify'
import { buildCctpSuiBurn, burnFromSui } from '../src/providers/cctp/sui'
import { getCctpChain, SUI_STABLECOIN_HANDLER_ORIGINAL } from '../src/providers/cctp/constants'
import type { CctpBurnParams } from '../src/providers/cctp/index'

const SUI_USDC = getCctpChain(1999)!.usdc
const SENDER = `0x${'5'.repeat(64)}`
const PKGS = {
  tokenMessengerMinter: `0x${'a1'.repeat(32)}`,
  messageTransmitter: `0x${'a2'.repeat(32)}`,
  stablecoinHandler: `0x${'a3'.repeat(32)}`,
  tmmState: `0x${'b1'.repeat(32)}`,
  mtState: `0x${'b2'.repeat(32)}`,
  handlerState: `0x${'b3'.repeat(32)}`,
  usdcTreasury: `0x${'b4'.repeat(32)}`
}
const MINT_RECIPIENT = `0x${'0'.repeat(24)}${'c'.repeat(40)}`

const params = (
  info: Record<string, unknown> = {},
  sui: Record<string, unknown> | null = {}
): CctpBurnParams =>
  ({
    quote: {} as never,
    source: getCctpChain(1999)!,
    fromAddress: SENDER,
    info: {
      amount: '1000000',
      dstDomain: 6,
      mintRecipient: MINT_RECIPIENT,
      destinationCaller: `0x${'0'.repeat(64)}`,
      maxFee: '1234',
      minFinalityThreshold: 2000,
      hookData: '0x636374702d666f7277617264',
      suiPackages: PKGS,
      ...info
    } as never,
    walletConnection: (sui === null ? {} : { sui: { ...connection(), ...sui } }) as never
  }) as CctpBurnParams

let provider: ReturnType<typeof makeProvider>
let signTransaction: ReturnType<typeof vi.fn>

function makeProvider() {
  const core = {
    getMoveFunction: vi.fn(),
    getObjects: vi.fn(),
    getBalance: vi.fn(),
    listCoins: vi.fn(),
    getObject: vi.fn(),
    getCurrentSystemState: vi.fn(),
    getChainIdentifier: vi.fn(),
    simulateTransaction: vi.fn().mockResolvedValue({
      $kind: 'Transaction',
      Transaction: { digest: 'sim', status: { success: true } }
    })
  }
  return {
    core,
    executeTransaction: vi.fn().mockResolvedValue({
      $kind: 'Transaction',
      Transaction: { digest: 'DIGEST', status: { success: true } }
    }),
    waitForTransaction: vi.fn().mockResolvedValue({
      $kind: 'Transaction',
      Transaction: { digest: 'DIGEST', status: { success: true } }
    })
  }
}

function connection() {
  return { provider, signTransaction }
}

const BYTES = new Uint8Array([1, 2, 3])

beforeEach(() => {
  provider = makeProvider()
  signTransaction = vi.fn().mockResolvedValue({ bytes: toBase64(BYTES), signature: 'SIG' })
  vi.spyOn(Transaction.prototype, 'build').mockResolvedValue(BYTES)
  vi.spyOn(Transaction, 'from').mockReturnValue('SIGNABLE' as never)
})
afterEach(() => vi.restoreAllMocks())

function commands(tx: Transaction) {
  const data = tx.getData()
  return {
    data,
    calls: data.commands.filter((c) => c.$kind === 'MoveCall').map((c) => c.MoveCall!)
  }
}

describe('buildCctpSuiBurn', () => {
  it('deposit_for_burn → handler::burn → complete_burn with the quoted packages', () => {
    const tx = new Transaction()
    buildCctpSuiBurn(tx, params())
    const { data, calls } = commands(tx)
    expect(calls.map((c) => `${c.package}::${c.module}::${c.function}`)).toEqual([
      `${PKGS.tokenMessengerMinter}::deposit_for_burn::deposit_for_burn`,
      `${PKGS.stablecoinHandler}::handler::burn`,
      `${PKGS.tokenMessengerMinter}::deposit_for_burn::complete_burn`
    ])
    expect(calls[0].typeArguments).toEqual([SUI_USDC])
    expect(calls[2].typeArguments).toEqual([
      SUI_USDC,
      `${SUI_STABLECOIN_HANDLER_ORIGINAL}::handler::Auth`
    ])
    // The USDC coin comes from the coinWithBalance intent
    const intent = data.commands.find((c) => c.$kind === '$Intent')
    expect(intent?.$Intent).toMatchObject({
      name: 'CoinWithBalance',
      data: { type: SUI_USDC, balance: 1000000n }
    })

    // deposit_for_burn arguments: coin, then pure args, then tmmState
    const inputs = data.inputs
    const arg = (a: any) => inputs[a.Input]
    const dfb = calls[0].arguments
    expect(dfb).toHaveLength(8)
    expect(arg(dfb[7])).toMatchObject({ UnresolvedObject: { objectId: PKGS.tmmState } })
    // handler::burn uses the receipt and coin returned by deposit_for_burn
    const burn = calls[1].arguments
    expect(burn[1]).toMatchObject({ NestedResult: [expect.any(Number), 0] })
    expect(burn[2]).toMatchObject({ NestedResult: [expect.any(Number), 1] })
    expect(arg(burn[0])).toMatchObject({ UnresolvedObject: { objectId: PKGS.handlerState } })
    expect(arg(burn[3])).toMatchObject({
      UnresolvedObject: { objectId: SUI_DENY_LIST_OBJECT_ID }
    })
    expect(arg(burn[4])).toMatchObject({ UnresolvedObject: { objectId: PKGS.usdcTreasury } })
    const complete = calls[2].arguments
    expect(complete[0]).toMatchObject({ NestedResult: [expect.any(Number), 0] })
    expect(arg(complete[1])).toMatchObject({ UnresolvedObject: { objectId: PKGS.tmmState } })
    expect(arg(complete[2])).toMatchObject({ UnresolvedObject: { objectId: PKGS.mtState } })
  })

  it('encodes the pure arguments (u32, address, u256, vector<u8>)', () => {
    const tx = new Transaction()
    buildCctpSuiBurn(tx, params())
    const { data, calls } = commands(tx)
    const pure = (i: number) =>
      (data.inputs[(calls[0].arguments[i] as any).Input] as any).Pure.bytes
    const fromB64 = (b: string) => Array.from(Buffer.from(b, 'base64'))
    expect(fromB64(pure(1))).toEqual([6, 0, 0, 0])
    expect(Buffer.from(fromB64(pure(2))).toString('hex')).toBe(MINT_RECIPIENT.slice(2))
    expect(fromB64(pure(3))).toEqual(new Array(32).fill(0))
    const u256 = fromB64(pure(4))
    expect(u256).toHaveLength(32)
    expect(u256[0] + u256[1] * 256).toBe(1234)
    expect(fromB64(pure(5))).toEqual([0xd0, 0x07, 0, 0])
    const hook = fromB64(pure(6))
    expect(hook[0]).toBe(12)
    expect(Buffer.from(hook.slice(1)).toString()).toBe('cctp-forward')
  })

  it('empty hookData encodes an empty vector', () => {
    const tx = new Transaction()
    buildCctpSuiBurn(tx, params({ hookData: '0x' }))
    const { data, calls } = commands(tx)
    const hook = (data.inputs[(calls[0].arguments[6] as any).Input] as any).Pure.bytes
    expect(Array.from(Buffer.from(hook, 'base64'))).toEqual([0])
  })
})

describe('burnFromSui', () => {
  it('registers { quoteId, txHash: digest } after signing, before executing (code review P1-3)', async () => {
    const signedBytes = new Uint8Array([9, 8, 7, 6])
    signTransaction.mockResolvedValue({ bytes: toBase64(signedBytes), signature: 'SIG' })
    await burnFromSui(params({ quoteId: 'q' }))
    expect(pending.registerPendingBurn).toHaveBeenCalledWith({
      quoteId: 'q',
      txHash: TransactionDataBuilder.getDigestFromBytes(signedBytes)
    })
    const order = pending.registerPendingBurn.mock.invocationCallOrder[0]
    expect(order).toBeGreaterThan(signTransaction.mock.invocationCallOrder[0])
    expect(order).toBeLessThan(provider.executeTransaction.mock.invocationCallOrder[0])
  })

  it('a failed registration does not block the burn', async () => {
    pending.registerPendingBurn.mockResolvedValueOnce(false)
    await expect(burnFromSui(params({ quoteId: 'q' }))).resolves.toBe('DIGEST')
  })

  it('does not register when the simulation fails (nothing is sent)', async () => {
    provider.core.simulateTransaction.mockResolvedValueOnce({
      effects: { status: { success: false, error: 'boom' } }
    } as never)
    await burnFromSui(params()).catch(() => undefined)
    expect(pending.registerPendingBurn).not.toHaveBeenCalled()
  })

  it('builds, simulates, signs the simulated bytes, executes and waits', async () => {
    await expect(burnFromSui(params())).resolves.toBe('DIGEST')
    expect(provider.core.simulateTransaction).toHaveBeenCalledWith({
      transaction: BYTES,
      include: { effects: true }
    })
    expect(Transaction.from).toHaveBeenCalledWith(BYTES)
    expect(signTransaction).toHaveBeenCalledWith({ transaction: 'SIGNABLE' })
    expect(provider.executeTransaction).toHaveBeenCalledWith({
      transaction: BYTES,
      signatures: ['SIG'],
      include: { effects: true }
    })
    expect(provider.waitForTransaction).toHaveBeenCalledWith({
      digest: 'DIGEST',
      include: { effects: true }
    })
  })

  it('submits the ML-DSA-65 signature of a post-quantum wallet unchanged', async () => {
    const keypair = MLDSA65Keypair.generate()
    vi.mocked(Transaction.prototype.build).mockRestore()
    const tx = new Transaction()
    tx.setSender(keypair.toSuiAddress())
    tx.setGasPrice(1000)
    tx.setGasBudget(10_000_000)
    tx.setGasPayment([
      { objectId: '0x1', version: '1', digest: '11111111111111111111111111111111' }
    ])
    const bytes = await tx.build()
    vi.spyOn(Transaction.prototype, 'build').mockResolvedValue(bytes)
    signTransaction.mockResolvedValue(await keypair.signTransaction(bytes))

    await expect(burnFromSui(params())).resolves.toBe('DIGEST')

    const [{ transaction, signatures }] = provider.executeTransaction.mock.calls[0]
    const publicKey = await verifyTransactionSignature(transaction, signatures[0], {
      address: keypair.toSuiAddress()
    })
    expect(publicKey.flag()).toBe(0x07)
  })

  it("ignores preswapRouting: 'mayan' (CCTP only takes USDC, no pre-swap)", async () => {
    await expect(burnFromSui(params({}, { preswapRouting: 'mayan' }))).resolves.toBe('DIGEST')
    expect(provider.executeTransaction).toHaveBeenCalledTimes(1)
    expect(provider.core.simulateTransaction).toHaveBeenCalledTimes(1)
  })

  it('sets the sender and gasBudget; builds with buildClient when given', async () => {
    const buildClient = makeProvider().core
    const build = vi.mocked(Transaction.prototype.build)
    let sender: string | null | undefined
    let budget: unknown
    build.mockImplementation(async function (this: Transaction) {
      sender = this.getData().sender
      budget = this.getData().gasData.budget
      return BYTES
    })
    await burnFromSui(params({}, { gasBudget: 5_000_000, buildClient: { core: buildClient } }))
    expect(sender).toBe(SENDER)
    expect(String(budget)).toBe('5000000')
    expect(build.mock.calls[0][0]).toEqual({ client: { core: buildClient } })
    expect(buildClient.simulateTransaction).toHaveBeenCalled()
    expect(provider.core.simulateTransaction).not.toHaveBeenCalled()
  })

  it('does not sign when the simulation fails', async () => {
    provider.core.simulateTransaction.mockResolvedValue({
      $kind: 'FailedTransaction',
      FailedTransaction: { digest: 'sim', status: { success: false, error: 'MoveAbort 5' } }
    })
    await expect(burnFromSui(params())).rejects.toThrow(
      'CCTP Sui burn simulation failed: MoveAbort 5'
    )
    expect(signTransaction).not.toHaveBeenCalled()
  })

  it.each([
    [{ effects: { status: { status: 'failure', error: { code: 1 } } } }, '{"code":1}'],
    [{ status: { success: false } }, '{"success":false}'],
    [{}, 'unknown simulation failure']
  ])('reports simulation failure details %#', async (tx, message) => {
    provider.core.simulateTransaction.mockResolvedValue({
      $kind: 'Transaction',
      Transaction: { digest: 'sim', ...tx }
    })
    await expect(burnFromSui(params())).rejects.toThrow(message)
  })

  it('accepts a success status in the effects', async () => {
    provider.core.simulateTransaction.mockResolvedValue({
      digest: 'sim',
      effects: { status: { status: 'success' } }
    })
    await expect(burnFromSui(params())).resolves.toBe('DIGEST')
  })

  it('a circular simulation error still yields a message', async () => {
    const error: Record<string, unknown> = {}
    error.self = error
    provider.core.simulateTransaction.mockResolvedValue({
      Transaction: { digest: 'sim', status: { success: false, error } }
    })
    await expect(burnFromSui(params())).rejects.toThrow('[object Object]')
  })

  it.each([
    ['network error', new TypeError('Failed to fetch')],
    ['timeout', new Error('Request timed out')],
    ['non-Error rejection', 'boom']
  ])(
    'submit throws (%s): CCTP_BURN_UNCONFIRMED with the digest of the signed bytes (code review P1-4)',
    async (_, cause) => {
      provider.executeTransaction.mockRejectedValue(cause)
      const error = await burnFromSui(params()).catch((e) => e)
      expect(error).toMatchObject({
        code: 'CCTP_BURN_UNCONFIRMED',
        txHash: TransactionDataBuilder.getDigestFromBytes(BYTES),
        cause
      })
      expect(error.txHash).toMatch(/^[1-9A-HJ-NP-Za-km-z]{43,44}$/)
      expect(provider.waitForTransaction).not.toHaveBeenCalled()
    }
  )

  it('the digest reported on a failed submit is the one the chain assigns', async () => {
    const bytes = await Transaction.prototype.build.call(new Transaction())
    const signedBytes = new Uint8Array([9, 8, 7, 6])
    signTransaction.mockResolvedValue({ bytes: toBase64(signedBytes), signature: 'SIG' })
    provider.executeTransaction.mockRejectedValue(new Error('timeout'))
    const error = await burnFromSui(params()).catch((e) => e)
    expect(bytes).toBe(BYTES)
    // From the bytes the wallet returned, which are what was submitted
    expect(error.txHash).toBe(TransactionDataBuilder.getDigestFromBytes(signedBytes))
  })

  it('throws when execution fails (nothing was burned)', async () => {
    provider.executeTransaction.mockResolvedValue({
      $kind: 'FailedTransaction',
      FailedTransaction: { digest: 'DIGEST', status: { success: false, error: 'abort' } }
    })
    const error = await burnFromSui(params()).catch((e) => e)
    expect(error.message).toContain('Sui bridge source transaction failed')
    expect(error.code).toBeUndefined()
  })

  it.each([
    ['wait rejects', () => provider.waitForTransaction.mockRejectedValue(new Error('timeout'))],
    ['wait returns nothing', () => provider.waitForTransaction.mockResolvedValue(undefined)],
    [
      'wait reports failure',
      () =>
        provider.waitForTransaction.mockResolvedValue({
          $kind: 'FailedTransaction',
          FailedTransaction: { digest: 'DIGEST', status: { success: false } }
        })
    ]
  ])('%s → CCTP_BURN_UNCONFIRMED with the digest', async (_, setup) => {
    setup()
    await expect(burnFromSui(params())).rejects.toMatchObject({
      code: 'CCTP_BURN_UNCONFIRMED',
      txHash: 'DIGEST'
    })
  })

  it('requires a Sui wallet connection', async () => {
    await expect(burnFromSui(params({}, null))).rejects.toThrow('Sui wallet connection not found')
  })

  it('rejects a provider without the Core API', async () => {
    await expect(burnFromSui(params({}, { provider: {} }))).rejects.toThrow(
      'Sui bridge provider must implement'
    )
  })
})
