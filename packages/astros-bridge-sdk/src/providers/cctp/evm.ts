/**
 * CCTP v2 burn on an EVM source chain (docs/cctp-v2-sdk-plan.md §3.3.3).
 */
import { Contract, Overrides, Signer } from 'ethers'
import type { CctpBurnParams } from './index'
import { EVM_TOKEN_MESSENGER_V2 } from './constants'
import { burnUnconfirmedError } from './errors'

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

type TxResponse = {
  hash: string
  wait(confirmations?: number): Promise<{ status?: number | null } | null>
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
  const burnTx: TxResponse =
    info.hookData !== '0x'
      ? await messenger.depositForBurnWithHook(...args, info.hookData, overrides)
      : await messenger.depositForBurn(...args, overrides)

  try {
    await connection.waitForTransaction({
      hash: burnTx.hash,
      confirmations: CCTP_EVM_CONFIRMATIONS
    })
    await assertSuccess(burnTx, 'CCTP burn')
  } catch (error) {
    throw burnUnconfirmedError(burnTx.hash, error)
  }
  return burnTx.hash
}
