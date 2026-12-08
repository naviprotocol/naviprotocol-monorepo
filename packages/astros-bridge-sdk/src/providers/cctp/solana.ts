/**
 * CCTP v2 burn on Solana (docs/cctp-v2-sdk-plan.md §3.3.4). Instruction layout checked against
 * circlefin/solana-cctp-contracts (ec16e95d, programs/v2/token-messenger-minter-v2, IDL
 * token_messenger_minter_v2.json):
 *
 *   deposit_for_burn           discriminator [215, 60, 61, 46, 114, 55, 128, 176]
 *   deposit_for_burn_with_hook discriminator [111, 245, 62, 131, 204, 108, 223, 155]
 *   params (borsh): amount u64, destination_domain u32, mint_recipient Pubkey,
 *     destination_caller Pubkey, max_fee u64, min_finality_threshold u32 [, hook_data Vec<u8>]
 *
 * The MessageSent event is stored in a fresh keypair account (`message_sent_event_data`) that
 * must co-sign; the user pays its rent (accepted in the plan, not reclaimed).
 */
// Explicit import: browsers without a global Buffer polyfill would fail before signing (code review P2-6)
import { Buffer } from 'buffer'
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type SendOptions
} from '@solana/web3.js'
import { toBase58 } from '@mysten/sui/utils'
import type { CctpBurnParams } from './index'
import { SOLANA_PROGRAMS } from './constants'
import { registerPendingBurn } from './pending'
import { getSolanaUsdcAta } from './encoding'
import { burnUnconfirmedError, expiredError, revertedError } from './errors'

export const DEPOSIT_FOR_BURN_DISCRIMINATOR = Uint8Array.from([215, 60, 61, 46, 114, 55, 128, 176])
export const DEPOSIT_FOR_BURN_WITH_HOOK_DISCRIMINATOR = Uint8Array.from([
  111, 245, 62, 131, 204, 108, 223, 155
])

/** CCTP v2 message header (148) + BurnMessageV2 body (228), before hook data */
const MESSAGE_FIXED_LEN = 148 + 228
/** Fee for two signatures (owner + event account) at 5000 lamports each */
export const SIGNATURE_FEE_LAMPORTS = 10_000

type SolanaSigner = (transaction: Transaction) => Promise<Transaction>

function hexToBytes(hex: string): Uint8Array {
  const body = hex.startsWith('0x') ? hex.slice(2) : hex
  return Uint8Array.from(Buffer.from(body, 'hex'))
}

function u32(value: number): Uint8Array {
  const out = new Uint8Array(4)
  new DataView(out.buffer).setUint32(0, value, true)
  return out
}

function u64(value: bigint): Uint8Array {
  const out = new Uint8Array(8)
  new DataView(out.buffer).setBigUint64(0, value, true)
  return out
}

/** Instruction data (discriminator + borsh params); exported for tests */
export function encodeDepositForBurnData(info: CctpBurnParams['info']): Uint8Array {
  const hook = hexToBytes(info.hookData)
  const withHook = hook.length > 0
  const parts = [
    withHook ? DEPOSIT_FOR_BURN_WITH_HOOK_DISCRIMINATOR : DEPOSIT_FOR_BURN_DISCRIMINATOR,
    u64(BigInt(info.amount)),
    u32(info.dstDomain),
    hexToBytes(info.mintRecipient),
    hexToBytes(info.destinationCaller),
    u64(BigInt(info.maxFee)),
    u32(info.minFinalityThreshold)
  ]
  if (withHook) parts.push(u32(hook.length), hook)
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** Size of the MessageSent account: discriminator + rent_payer + created_at + Vec<u8> */
export function messageSentAccountSize(hookData: string): number {
  return 8 + 32 + 8 + 4 + MESSAGE_FIXED_LEN + hexToBytes(hookData).length
}

const pda = (seeds: (Uint8Array | Buffer)[], program: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds, program)[0]

/** The deposit_for_burn(_with_hook) instruction; exported for tests */
export function buildDepositForBurnInstruction(
  params: CctpBurnParams,
  owner: PublicKey,
  eventData: PublicKey
): TransactionInstruction {
  const { info, source } = params
  const tmm = new PublicKey(SOLANA_PROGRAMS.tokenMessengerMinterV2)
  const mt = new PublicKey(SOLANA_PROGRAMS.messageTransmitterV2)
  const mint = new PublicKey(source.usdc)
  const seed = (s: string) => Buffer.from(s)
  const keys = [
    { pubkey: owner, isSigner: true, isWritable: false },
    // event_rent_payer: the owner pays the MessageSent account rent
    { pubkey: owner, isSigner: true, isWritable: true },
    { pubkey: pda([seed('sender_authority')], tmm), isSigner: false, isWritable: false },
    {
      pubkey: new PublicKey(getSolanaUsdcAta(owner.toBase58())),
      isSigner: false,
      isWritable: true
    },
    {
      pubkey: pda([seed('denylist_account'), owner.toBuffer()], tmm),
      isSigner: false,
      isWritable: false
    },
    { pubkey: pda([seed('message_transmitter')], mt), isSigner: false, isWritable: true },
    { pubkey: pda([seed('token_messenger')], tmm), isSigner: false, isWritable: false },
    {
      pubkey: pda([seed('remote_token_messenger'), seed(String(info.dstDomain))], tmm),
      isSigner: false,
      isWritable: false
    },
    { pubkey: pda([seed('token_minter')], tmm), isSigner: false, isWritable: false },
    {
      pubkey: pda([seed('local_token'), mint.toBuffer()], tmm),
      isSigner: false,
      isWritable: true
    },
    { pubkey: mint, isSigner: false, isWritable: true },
    { pubkey: eventData, isSigner: true, isWritable: true },
    { pubkey: mt, isSigner: false, isWritable: false },
    { pubkey: tmm, isSigner: false, isWritable: false },
    { pubkey: new PublicKey(SOLANA_PROGRAMS.splToken), isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    // #[event_cpi]
    { pubkey: pda([seed('__event_authority')], tmm), isSigner: false, isWritable: false },
    { pubkey: tmm, isSigner: false, isWritable: false }
  ]
  return new TransactionInstruction({
    programId: tmm,
    keys,
    data: Buffer.from(encodeDepositForBurnData(info))
  })
}

function insufficientSol(required: number, balance: number): Error {
  return Object.assign(
    new Error(
      `Not enough SOL for the CCTP burn: need ${required} lamports (event account rent + fees), have ${balance}`
    ),
    { code: 'CCTP_INSUFFICIENT_SOL', required, balance }
  )
}

/** `name` of web3.js's TransactionExpiredBlockheightExceededError (set on its prototype) */
const EXPIRED_ERROR_NAME = 'TransactionExpiredBlockheightExceededError'

/**
 * The RPC's preflight simulation rejected the transaction: the node did not forward it, so
 * nothing was sent. Every other send failure (timeout, dropped connection, an error after
 * forwarding) may have reached the cluster.
 */
function isPreflightRejection(error: unknown): boolean {
  // Duck-typed, not instanceof: the wallet's Connection may come from another copy of
  // @solana/web3.js than this SDK's (the app bundles several), whose classes differ
  const e = error as { getLogs?: unknown; message?: unknown } | null | undefined
  return (
    typeof e?.getLogs === 'function' &&
    typeof e.message === 'string' &&
    e.message.startsWith('Simulation failed')
  )
}

/** By name for the same reason: another web3.js copy throws its own class */
function isBlockheightExpired(error: unknown): boolean {
  return (error as { name?: unknown } | null | undefined)?.name === EXPIRED_ERROR_NAME
}

/** Burns USDC on Solana and returns the transaction signature */
export async function burnFromSolana(params: CctpBurnParams): Promise<string> {
  const wallet = params.walletConnection.solana
  if (!wallet) throw new Error('Solana wallet connection not found')
  const connection = wallet.connection as Connection
  const owner = new PublicKey(params.fromAddress)

  const rent = await connection.getMinimumBalanceForRentExemption(
    messageSentAccountSize(params.info.hookData)
  )
  const balance = await connection.getBalance(owner)
  const required = rent + SIGNATURE_FEE_LAMPORTS
  if (balance < required) throw insufficientSol(required, balance)

  const eventData = Keypair.generate()
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash()
  const tx = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(
    buildDepositForBurnInstruction(params, owner, eventData.publicKey)
  )
  tx.partialSign(eventData)
  const signed = await (wallet.signTransaction as SolanaSigner)(tx)

  // The fee payer's signature is the transaction id: known before sending, so a send that
  // throws after the RPC may have forwarded it still reports the hash (code review P1-4)
  const signature = signed.signature ? toBase58(signed.signature) : undefined
  if (!signature) throw new Error('Solana wallet returned an unsigned CCTP burn transaction')
  // Before broadcast: the API can track this signature even if the page dies (code review P1-3)
  await registerPendingBurn({ quoteId: params.info.quoteId, txHash: signature })
  try {
    await connection.sendRawTransaction(
      signed.serialize(),
      wallet.sendOptions as SendOptions | undefined
    )
  } catch (error) {
    if (isPreflightRejection(error)) throw error
    throw burnUnconfirmedError(signature, error)
  }
  let failure: unknown
  try {
    const result = await connection.confirmTransaction(
      { signature, blockhash, lastValidBlockHeight },
      'confirmed'
    )
    failure = result.value.err
  } catch (error) {
    if (!isBlockheightExpired(error)) {
      throw burnUnconfirmedError(signature, error)
    }
    await settleExpired(connection, signature, error)
    return signature
  }
  // Landed with an error: nothing was burned, a plain failure the user can retry (code review)
  if (failure) throw revertedError(signature, new Error(JSON.stringify(failure)))
  return signature
}

/**
 * The blockhash expired while waiting. Ask the cluster once whether the signature landed:
 * landed → success or revert; unknown → it can never land now, so the burn failed. A failed
 * status lookup stays "unconfirmed" so the hash is still reported (code review).
 */
async function settleExpired(
  connection: Connection,
  signature: string,
  cause: unknown
): Promise<void> {
  let status
  try {
    status = (await connection.getSignatureStatus(signature, { searchTransactionHistory: true }))
      .value
  } catch (error) {
    throw burnUnconfirmedError(signature, error)
  }
  if (!status) throw expiredError(signature, cause)
  if (status.err) throw revertedError(signature, new Error(JSON.stringify(status.err)))
  // Only processed: could still be dropped, so keep it unconfirmed (reported, tracked by the API)
  if (status.confirmationStatus === 'processed') throw burnUnconfirmedError(signature, cause)
}
