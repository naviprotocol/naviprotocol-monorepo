/**
 * CCTP v2 burn on an EVM source chain (docs/cctp-v2-sdk-plan.md §3.3.3).
 */
import { Contract, Overrides, Signer } from 'ethers'
import type { CctpBurnParams } from './index'
import { EVM_TOKEN_MESSENGER_V2 } from './constants'
import { burnUnconfirmedError } from './errors'
import { registerPendingBurn } from './pending'

const ERC20_ABI = [
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)'
]

export const TOKEN_MESSENGER_V2_ABI = [
  'function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)',
  'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)'
]

/** Circle observes finality itself; one confirmation only proves the burn did not revert */
export const CCTP_EVM_CONFIRMATIONS = 1

/** How long to wait for the burn receipt before handing the hash back as unconfirmed */
export const CCTP_EVM_BURN_WAIT_TIMEOUT_MS = 10 * 60 * 1000

type TxResponse = {
  hash: string
  wait(confirmations?: number, timeout?: number): Promise<{ status?: number | null } | null>
  /** ethers v6: a copy of the response that scans for wallet speed-ups from this block */
  replaceableTransaction?(startBlock: number): TxResponse
}

/**
 * ethers only detects a sped-up / cancelled transaction when the response knows the block it
 * was sent at, and Contract calls drop that (ContractTransactionResponse resets it to -1).
 * Re-arm it with a block number read before sending.
 */
export function withReplacementDetection(tx: TxResponse, startBlock: number | null): TxResponse {
  if (startBlock == null || startBlock < 0 || typeof tx.replaceableTransaction !== 'function') {
    return tx
  }
  return tx.replaceableTransaction(startBlock)
}

async function assertSuccess(tx: TxResponse, action: string): Promise<void> {
  let receipt: { status?: number | null } | null
  try {
    receipt = await tx.wait(CCTP_EVM_CONFIRMATIONS)
  } catch (error) {
    throw Object.assign(new Error(`${action} failed: ${(error as Error)?.message ?? error}`), {
      cause: error
    })
  }
  if (!receipt || receipt.status !== 1) throw new Error(`${action} failed: transaction reverted`)
}

export async function burnFromEvm({
  info,
  source,
  fromAddress,
  walletConnection
}: CctpBurnParams): Promise<string> {
  const connection = walletConnection.evm
  if (!connection) throw new Error('EVM wallet connection not found')
  const signer = connection.signer as Signer
  if (!signer) throw new Error('EVM signer not found')

  // The signer must be on the source chain and be the quoted sender
  const network = await signer.provider?.getNetwork()
  if (!network) throw new Error('EVM signer has no provider')
  if (Number(network.chainId) !== source.chainId) {
    throw new Error(
      `EVM signer is on chain ${network.chainId}, but the quote burns on chain ${source.chainId}`
    )
  }
  const signerAddress = await signer.getAddress()
  if (signerAddress.toLowerCase() !== fromAddress.toLowerCase()) {
    throw new Error(`EVM signer ${signerAddress} does not match fromAddress ${fromAddress}`)
  }

  const amount = BigInt(info.amount)
  const usdc = new Contract(source.usdc, ERC20_ABI, signer)
  const allowance: bigint = await usdc.allowance(fromAddress, EVM_TOKEN_MESSENGER_V2)
  if (allowance < amount) {
    // Exact amount, never unlimited
    const approveTx: TxResponse = await usdc.approve(EVM_TOKEN_MESSENGER_V2, amount)
    await assertSuccess(approveTx, 'USDC approve')
  }

  const messenger = new Contract(EVM_TOKEN_MESSENGER_V2, TOKEN_MESSENGER_V2_ABI, signer)
  const overrides = (connection.overrides ?? {}) as Overrides
  const args = [
    amount,
    info.dstDomain,
    info.mintRecipient,
    source.usdc,
    info.destinationCaller,
    BigInt(info.maxFee),
    info.minFinalityThreshold
  ]
  // Read before sending: the replacement can land in any block after this one
  const startBlock = await (signer.provider?.getBlockNumber() ?? Promise.resolve(null)).catch(
    () => null
  )
  // Before the wallet prompt: lets the API find the burn even if the page dies after
  // broadcast (code review P1-3). Without a start block there is nothing to scan from.
  if (startBlock !== null) {
    await registerPendingBurn({ quoteId: info.quoteId, sender: fromAddress, startBlock })
  }
  const burnTx: TxResponse =
    info.hookData !== '0x'
      ? await messenger.depositForBurnWithHook(...args, info.hookData, overrides)
      : await messenger.depositForBurn(...args, overrides)

  return waitForBurn(withReplacementDetection(burnTx, startBlock))
}

type ReplacedError = {
  code?: unknown
  reason?: unknown
  cancelled?: unknown
  hash?: unknown
  receipt?: { hash?: unknown; status?: number | null } | null
}

/** Mined and reverted: nothing was burned, so this is a plain failure the user can retry */
function revertedError(hash: string, cause?: unknown): Error {
  return Object.assign(new Error(`CCTP burn ${hash} reverted`), {
    code: 'CCTP_BURN_REVERTED',
    ...(cause === undefined ? {} : { cause })
  })
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Waits on the transaction object itself rather than the wallet's waitForTransaction, which
 * only knows the original hash: when the user speeds the burn up in the wallet, ethers'
 * wait() reports the replacement and its receipt (docs/cctp-v2-sdk-plan.md §3.9).
 * Returns the hash that actually burned.
 */
export async function waitForBurn(
  burnTx: TxResponse,
  timeoutMs: number = CCTP_EVM_BURN_WAIT_TIMEOUT_MS
): Promise<string> {
  let receipt: { status?: number | null } | null
  try {
    // ethers' own timeout also stops its replacement scan; the race is a backstop
    receipt = await withTimeout(burnTx.wait(CCTP_EVM_CONFIRMATIONS, timeoutMs), timeoutMs)
  } catch (error) {
    const replaced = error as ReplacedError | null
    // ethers' wait() throws on a mined revert instead of returning the receipt
    if (replaced?.code === 'CALL_EXCEPTION' && replaced.receipt?.status === 0) {
      throw revertedError(burnTx.hash, error)
    }
    if (replaced?.code === 'TRANSACTION_REPLACED') {
      if (replaced.reason === 'repriced' && replaced.cancelled !== true) {
        const hash =
          typeof replaced.receipt?.hash === 'string' ? replaced.receipt.hash : replaced.hash
        if (typeof hash === 'string' && replaced.receipt?.status === 1) return hash
        // The speed-up was mined and reverted: nothing was burned
        if (replaced.receipt?.status === 0) {
          throw revertedError(typeof hash === 'string' ? hash : burnTx.hash, error)
        }
        // Sped up but no usable receipt: track the replacement
        throw burnUnconfirmedError(typeof hash === 'string' ? hash : burnTx.hash, error)
      }
      // Cancelled, or replaced by a different transaction: nothing was burned
      throw Object.assign(
        new Error(`CCTP burn ${burnTx.hash} was ${String(replaced.reason)} in the wallet`),
        {
          code: 'CCTP_BURN_REPLACED',
          cause: error
        }
      )
    }
    throw burnUnconfirmedError(burnTx.hash, error)
  }
  if (!receipt) throw burnUnconfirmedError(burnTx.hash, new Error('no receipt'))
  if (receipt.status !== 1) {
    throw revertedError(burnTx.hash)
  }
  return burnTx.hash
}
