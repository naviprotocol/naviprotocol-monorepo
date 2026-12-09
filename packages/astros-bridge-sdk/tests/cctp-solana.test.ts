import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const pending = vi.hoisted(() => ({ registerPendingBurn: vi.fn(async () => true) }))
vi.mock('../src/providers/cctp/pending', () => pending)
import {
  Keypair,
  PublicKey,
  SendTransactionError,
  SystemProgram,
  Transaction,
  TransactionExpiredBlockheightExceededError
} from '@solana/web3.js'
import { toBase58 } from '@mysten/sui/utils'
import {
  buildDepositForBurnInstruction,
  burnFromSolana,
  DEPOSIT_FOR_BURN_DISCRIMINATOR,
  DEPOSIT_FOR_BURN_WITH_HOOK_DISCRIMINATOR,
  encodeDepositForBurnData,
  messageSentAccountSize,
  SIGNATURE_FEE_LAMPORTS
} from '../src/providers/cctp/solana'
import { getCctpChain, SOLANA_PROGRAMS } from '../src/providers/cctp/constants'
import { getSolanaUsdcAta } from '../src/providers/cctp/encoding'
import type { CctpBurnParams } from '../src/providers/cctp/index'

const OWNER = Keypair.generate()
const TMM = new PublicKey(SOLANA_PROGRAMS.tokenMessengerMinterV2)
const MT = new PublicKey(SOLANA_PROGRAMS.messageTransmitterV2)
const USDC = new PublicKey(getCctpChain(0)!.usdc)
const RECIPIENT = `0x${'0'.repeat(24)}${'c'.repeat(40)}`
const HOOK = '0x636374702d666f7277617264'
const RENT = 3_000_000
const BLOCKHASH = Keypair.generate().publicKey.toBase58()

const anchorDisc = (name: string) =>
  Uint8Array.from(createHash('sha256').update(`global:${name}`).digest().subarray(0, 8))
const pda = (seeds: (Buffer | Uint8Array)[], program: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds, program)[0]

let conn: Record<string, ReturnType<typeof vi.fn>>
let signTransaction: ReturnType<typeof vi.fn>

/** The fee payer's signature of the transaction the wallet signed: its id */
const sentSignature = () => toBase58((signTransaction.mock.calls[0][0] as Transaction).signature!)

const params = (info: Record<string, unknown> = {}, solana: unknown = 'default'): CctpBurnParams =>
  ({
    quote: {} as never,
    source: getCctpChain(0)!,
    fromAddress: OWNER.publicKey.toBase58(),
    info: {
      amount: '1000000',
      dstDomain: 6,
      mintRecipient: RECIPIENT,
      destinationCaller: `0x${'0'.repeat(64)}`,
      maxFee: '1234',
      minFinalityThreshold: 1000,
      hookData: HOOK,
      ...info
    },
    walletConnection:
      solana === 'default'
        ? { solana: { connection: conn, signTransaction, sendOptions: { skipPreflight: true } } }
        : (solana as never)
  }) as never

beforeEach(() => {
  conn = {
    getMinimumBalanceForRentExemption: vi.fn(async () => RENT),
    getBalance: vi.fn(async () => RENT + SIGNATURE_FEE_LAMPORTS),
    getLatestBlockhash: vi.fn(async () => ({ blockhash: BLOCKHASH, lastValidBlockHeight: 100 })),
    sendRawTransaction: vi.fn(async () => 'SIG'),
    confirmTransaction: vi.fn(async () => ({ value: { err: null } }))
  }
  signTransaction = vi.fn(async (tx: Transaction) => {
    tx.partialSign(OWNER)
    return tx
  })
})

describe('encodeDepositForBurnData', () => {
  it('discriminators match anchor sha256("global:<name>")[0..8] (IDL)', () => {
    expect(DEPOSIT_FOR_BURN_DISCRIMINATOR).toEqual(anchorDisc('deposit_for_burn'))
    expect(DEPOSIT_FOR_BURN_WITH_HOOK_DISCRIMINATOR).toEqual(
      anchorDisc('deposit_for_burn_with_hook')
    )
  })

  it('with hookData: deposit_for_burn_with_hook, borsh little-endian, Vec<u8> length prefix', () => {
    const data = Buffer.from(
      encodeDepositForBurnData(
        params({ amount: '18446744073709551615', maxFee: '258', dstDomain: 0x01020304 }).info
      )
    )
    expect(data.subarray(0, 8)).toEqual(Buffer.from(DEPOSIT_FOR_BURN_WITH_HOOK_DISCRIMINATOR))
    expect(data.readBigUInt64LE(8)).toBe(18446744073709551615n)
    expect(data.readUInt32LE(16)).toBe(0x01020304)
    expect(data.subarray(20, 52).toString('hex')).toBe(RECIPIENT.slice(2))
    expect(data.subarray(52, 84)).toEqual(Buffer.alloc(32))
    expect(data.readBigUInt64LE(84)).toBe(258n)
    expect(data.readUInt32LE(92)).toBe(1000)
    expect(data.readUInt32LE(96)).toBe(12)
    expect(data.subarray(100).toString()).toBe('cctp-forward')
    expect(data.length).toBe(112)
  })

  it('empty hookData ("0x"): plain deposit_for_burn, no hook field', () => {
    const data = encodeDepositForBurnData(params({ hookData: '0x' }).info)
    expect(data.subarray(0, 8)).toEqual(DEPOSIT_FOR_BURN_DISCRIMINATOR)
    expect(data.length).toBe(96)
  })
})

describe('messageSentAccountSize', () => {
  it('8 + 32 + 8 + 4 + 148 header + 228 burn body + hook bytes', () => {
    expect(messageSentAccountSize('0x')).toBe(428)
    expect(messageSentAccountSize(HOOK)).toBe(440)
    // hex without 0x prefix is accepted too
    expect(messageSentAccountSize('abcd')).toBe(430)
  })
})

describe('buildDepositForBurnInstruction', () => {
  it('account order, PDAs and flags follow DepositForBurnContext + event_cpi', () => {
    const event = Keypair.generate().publicKey
    const ix = buildDepositForBurnInstruction(params(), OWNER.publicKey, event)
    const s = (x: string) => Buffer.from(x)
    expect(ix.programId.equals(TMM)).toBe(true)
    const expected: [PublicKey, boolean, boolean][] = [
      [OWNER.publicKey, true, false],
      [OWNER.publicKey, true, true],
      [pda([s('sender_authority')], TMM), false, false],
      [new PublicKey(getSolanaUsdcAta(OWNER.publicKey.toBase58())), false, true],
      [pda([s('denylist_account'), OWNER.publicKey.toBuffer()], TMM), false, false],
      [pda([s('message_transmitter')], MT), false, true],
      [pda([s('token_messenger')], TMM), false, false],
      [pda([s('remote_token_messenger'), s('6')], TMM), false, false],
      [pda([s('token_minter')], TMM), false, false],
      [pda([s('local_token'), USDC.toBuffer()], TMM), false, true],
      [USDC, false, true],
      [event, true, true],
      [MT, false, false],
      [TMM, false, false],
      [new PublicKey(SOLANA_PROGRAMS.splToken), false, false],
      [SystemProgram.programId, false, false],
      [pda([s('__event_authority')], TMM), false, false],
      [TMM, false, false]
    ]
    expect(ix.keys).toHaveLength(18)
    ix.keys.forEach((key, i) => {
      const [pubkey, isSigner, isWritable] = expected[i]
      expect({
        i,
        key: key.pubkey.toBase58(),
        isSigner: key.isSigner,
        isWritable: key.isWritable
      }).toEqual({ i, key: pubkey.toBase58(), isSigner, isWritable })
    })
  })

  it('remote_token_messenger seed is the decimal domain string', () => {
    const ix = buildDepositForBurnInstruction(
      params({ dstDomain: 10 }),
      OWNER.publicKey,
      OWNER.publicKey
    )
    expect(
      ix.keys[7].pubkey.equals(pda([Buffer.from('remote_token_messenger'), Buffer.from('10')], TMM))
    ).toBe(true)
  })
})

describe('burnFromSolana', () => {
  it('registers { quoteId, txHash: signature } after signing, before sending (code review P1-3)', async () => {
    const signature = await burnFromSolana(params({ quoteId: 'q' }))
    expect(pending.registerPendingBurn).toHaveBeenCalledWith({ quoteId: 'q', txHash: signature })
    const order = pending.registerPendingBurn.mock.invocationCallOrder[0]
    expect(order).toBeGreaterThan(signTransaction.mock.invocationCallOrder[0])
    expect(order).toBeLessThan(conn.sendRawTransaction.mock.invocationCallOrder[0])
  })

  it('a failed registration does not block the burn', async () => {
    pending.registerPendingBurn.mockResolvedValueOnce(false)
    const signature = await burnFromSolana(params({ quoteId: 'q' }))
    expect(signature).toBe(sentSignature())
    expect(conn.sendRawTransaction).toHaveBeenCalledTimes(1)
  })

  it('checks SOL, signs with event keypair + wallet, sends with sendOptions and confirms', async () => {
    const signature = await burnFromSolana(params())
    expect(signature).toBe(sentSignature())
    expect(conn.getMinimumBalanceForRentExemption).toHaveBeenCalledWith(440)
    const tx = signTransaction.mock.calls[0][0] as Transaction
    // event account already signed before the wallet sees it
    expect(tx.signatures.filter((sig) => sig.signature !== null)).toHaveLength(2)
    expect(tx.feePayer?.equals(OWNER.publicKey)).toBe(true)
    expect(tx.recentBlockhash).toBe(BLOCKHASH)
    const event = tx.instructions[0].keys[11].pubkey
    expect(tx.signatures.map((sig) => sig.publicKey.toBase58())).toContain(event.toBase58())
    expect(tx.verifySignatures()).toBe(true)
    const [raw, opts] = conn.sendRawTransaction.mock.calls[0]
    expect(Buffer.from(raw)).toEqual(tx.serialize())
    expect(opts).toEqual({ skipPreflight: true })
    expect(conn.confirmTransaction).toHaveBeenCalledWith(
      { signature, blockhash: BLOCKHASH, lastValidBlockHeight: 100 },
      'confirmed'
    )
  })

  it('uses a fresh event keypair each call', async () => {
    await burnFromSolana(params())
    await burnFromSolana(params())
    const events = signTransaction.mock.calls.map((c) =>
      (c[0] as Transaction).instructions[0].keys[11].pubkey.toBase58()
    )
    expect(events[0]).not.toBe(events[1])
  })

  it('SOL below rent + fees: CCTP_INSUFFICIENT_SOL, nothing signed or sent', async () => {
    conn.getBalance.mockResolvedValue(RENT + SIGNATURE_FEE_LAMPORTS - 1)
    await expect(burnFromSolana(params())).rejects.toMatchObject({
      code: 'CCTP_INSUFFICIENT_SOL',
      required: RENT + SIGNATURE_FEE_LAMPORTS,
      balance: RENT + SIGNATURE_FEE_LAMPORTS - 1
    })
    expect(signTransaction).not.toHaveBeenCalled()
    expect(conn.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('missing Solana wallet connection', async () => {
    await expect(burnFromSolana(params({}, {}))).rejects.toThrow(
      'Solana wallet connection not found'
    )
  })

  it('wallet rejects signing: error passes through, nothing sent', async () => {
    signTransaction.mockRejectedValue(new Error('User rejected'))
    await expect(burnFromSolana(params())).rejects.toThrow('User rejected')
    expect(conn.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('the hash is the fee payer signature, not what the RPC echoes back', async () => {
    conn.sendRawTransaction.mockResolvedValue('SOMETHING_ELSE')
    const signature = await burnFromSolana(params())
    expect(signature).toBe(sentSignature())
    expect(signature).toHaveLength(sentSignature().length)
    expect(signature).not.toBe('SOMETHING_ELSE')
  })

  it.each([
    ['network error', new TypeError('Failed to fetch')],
    ['timeout', new Error('timeout of 30000ms exceeded')],
    [
      'RPC error after forwarding (skipPreflight)',
      new SendTransactionError({
        action: 'send',
        signature: '',
        transactionMessage: 'Node is behind'
      })
    ],
    ['non-Error rejection', 'boom']
  ])(
    'send throws (%s): CCTP_BURN_UNCONFIRMED with the signature, never confirmed (code review P1-4)',
    async (_, cause) => {
      conn.sendRawTransaction.mockRejectedValue(cause)
      const error = await burnFromSolana(params()).catch((e) => e)
      expect(error).toMatchObject({
        code: 'CCTP_BURN_UNCONFIRMED',
        txHash: sentSignature(),
        cause
      })
      expect(conn.confirmTransaction).not.toHaveBeenCalled()
    }
  )

  it('preflight simulation rejects: nothing was forwarded, error passes through', async () => {
    const rejection = new SendTransactionError({
      action: 'simulate',
      signature: '',
      transactionMessage: 'Transaction simulation failed: Blockhash not found',
      logs: []
    })
    conn.sendRawTransaction.mockRejectedValue(rejection)
    const error = await burnFromSolana(params()).catch((e) => e)
    expect(error).toBe(rejection)
    expect(error.code).toBeUndefined()
  })

  it('preflight rejection from another web3.js copy (not instanceof): still passes through', async () => {
    // What a SendTransactionError of the app's own @solana/web3.js looks like to this SDK
    const foreign = Object.assign(new Error('Simulation failed. \nMessage: x'), {
      getLogs: async () => [],
      transactionMessage: 'x'
    })
    expect(foreign).not.toBeInstanceOf(SendTransactionError)
    conn.sendRawTransaction.mockRejectedValue(foreign)
    const error = await burnFromSolana(params()).catch((e) => e)
    expect(error).toBe(foreign)
    expect(error.code).toBeUndefined()
  })

  it.each([
    [
      'a send error whose message is not a simulation failure',
      { getLogs: async () => [] },
      'Node is behind'
    ],
    ['a plain error saying simulation failed, without getLogs', {}, 'Simulation failed. x']
  ])('%s: CCTP_BURN_UNCONFIRMED', async (_, extra, message) => {
    conn.sendRawTransaction.mockRejectedValue(Object.assign(new Error(message), extra))
    const error = await burnFromSolana(params()).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_UNCONFIRMED', txHash: sentSignature() })
  })

  it('wallet returns an unsigned transaction: fails before sending', async () => {
    signTransaction.mockImplementation(async (tx: Transaction) => tx)
    await expect(burnFromSolana(params())).rejects.toThrow('unsigned CCTP burn transaction')
    expect(conn.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('confirmation throws: CCTP_BURN_UNCONFIRMED carrying the signature', async () => {
    conn.confirmTransaction.mockRejectedValue(new Error('block height exceeded'))
    const error = await burnFromSolana(params()).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_UNCONFIRMED', txHash: sentSignature() })
  })

  it('transaction landed with an error: CCTP_BURN_REVERTED, nothing burned (code review)', async () => {
    conn.confirmTransaction.mockResolvedValue({ value: { err: { InstructionError: [0, 'x'] } } })
    const error = await burnFromSolana(params()).catch((e) => e)
    expect(error.code).toBe('CCTP_BURN_REVERTED')
    expect(error.message).toContain(sentSignature())
    expect(error.cause.message).toContain('InstructionError')
  })

  describe('blockhash expired while confirming (code review)', () => {
    const expired = () => new TransactionExpiredBlockheightExceededError('SIG')
    beforeEach(() => {
      conn.confirmTransaction.mockRejectedValue(expired())
      conn.getSignatureStatus = vi.fn(async () => ({ value: null }))
    })

    it('signature unknown to the cluster: CCTP_BURN_EXPIRED', async () => {
      const error = await burnFromSolana(params()).catch((e) => e)
      expect(error.code).toBe('CCTP_BURN_EXPIRED')
      expect(conn.getSignatureStatus).toHaveBeenCalledWith(sentSignature(), {
        searchTransactionHistory: true
      })
    })

    it('landed with an error: CCTP_BURN_REVERTED', async () => {
      conn.getSignatureStatus.mockResolvedValue({
        value: { err: { InstructionError: [0, 'x'] }, confirmationStatus: 'confirmed' }
      })
      expect(await burnFromSolana(params()).catch((e) => e)).toMatchObject({
        code: 'CCTP_BURN_REVERTED'
      })
    })

    it.each(['confirmed', 'finalized'])(
      'landed (%s) without error: returns the signature',
      async (confirmationStatus) => {
        conn.getSignatureStatus.mockResolvedValue({ value: { err: null, confirmationStatus } })
        const signature = await burnFromSolana(params())
        expect(signature).toBe(sentSignature())
      }
    )

    it('only processed: CCTP_BURN_UNCONFIRMED (could still be dropped)', async () => {
      conn.getSignatureStatus.mockResolvedValue({
        value: { err: null, confirmationStatus: 'processed' }
      })
      const error = await burnFromSolana(params()).catch((e) => e)
      expect(error).toMatchObject({ code: 'CCTP_BURN_UNCONFIRMED', txHash: sentSignature() })
    })

    it('expired error from another web3.js copy (not instanceof): still settled by its status', async () => {
      // The wallet Connection belongs to the app's web3.js, whose error class is not ours:
      // matched by name, as web3.js sets it on the prototype
      class ForeignExpired extends Error {}
      Object.defineProperty(ForeignExpired.prototype, 'name', {
        value: 'TransactionExpiredBlockheightExceededError'
      })
      const foreign = new ForeignExpired('Signature SIG has expired: block height exceeded.')
      expect(foreign).not.toBeInstanceOf(TransactionExpiredBlockheightExceededError)
      conn.confirmTransaction.mockRejectedValue(foreign)
      conn.getSignatureStatus.mockResolvedValue({
        value: { err: null, confirmationStatus: 'finalized' }
      })
      expect(await burnFromSolana(params())).toBe(sentSignature())
      expect(conn.getSignatureStatus).toHaveBeenCalledOnce()
    })

    it('another timeout error is not settled: CCTP_BURN_UNCONFIRMED without a status lookup', async () => {
      conn.confirmTransaction.mockRejectedValue(
        Object.assign(new Error('timeout'), { name: 'TransactionExpiredTimeoutError' })
      )
      const error = await burnFromSolana(params()).catch((e) => e)
      expect(error.code).toBe('CCTP_BURN_UNCONFIRMED')
      expect(conn.getSignatureStatus).not.toHaveBeenCalled()
    })

    it('status lookup fails: CCTP_BURN_UNCONFIRMED, the hash is still reported', async () => {
      conn.getSignatureStatus.mockRejectedValue(new Error('rpc down'))
      const error = await burnFromSolana(params()).catch((e) => e)
      expect(error).toMatchObject({ code: 'CCTP_BURN_UNCONFIRMED', txHash: sentSignature() })
      expect(error.message).toContain('rpc down')
    })
  })
})

describe('no global Buffer (code review P2-6)', () => {
  it('builds the instruction and sizes the event account when globalThis.Buffer is missing', () => {
    const event = Keypair.generate().publicKey
    const expected = buildDepositForBurnInstruction(params(), OWNER.publicKey, event)
    const saved = globalThis.Buffer
    // Simulate a browser without a Buffer polyfill
    ;(globalThis as { Buffer?: unknown }).Buffer = undefined
    try {
      expect(messageSentAccountSize(HOOK)).toBe(440)
      const ix = buildDepositForBurnInstruction(params(), OWNER.publicKey, event)
      expect(Array.from(ix.data)).toEqual(Array.from(expected.data))
      expect(ix.keys.map((k) => k.pubkey.toBase58())).toEqual(
        expected.keys.map((k) => k.pubkey.toBase58())
      )
    } finally {
      globalThis.Buffer = saved
    }
  })
})
