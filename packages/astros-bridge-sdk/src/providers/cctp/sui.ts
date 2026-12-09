/**
 * CCTP v2 burn on Sui (docs/cctp-v2-sdk-plan.md §3.3.5). One PTB, call order confirmed on mainnet
 * and against circlefin/sui-cctp (token_messenger_minter_v2 / stablecoin_handler):
 *
 *   coin                 = coinWithBalance(USDC, amount)          // exact amount: handler::burn
 *                                                                 // aborts unless coin == amount
 *   (receipt, coin)      = deposit_for_burn::deposit_for_burn<USDC>(coin, dstDomain, mintRecipient,
 *                            destinationCaller, maxFee: u256, minFinalityThreshold, hookData, &tmmState)
 *   ticket               = handler::burn(&handlerState, receipt, coin, &DenyList, &mut Treasury<USDC>)
 *   deposit_for_burn::complete_burn<USDC, handler::Auth>(ticket, &tmmState, &mtState)
 */
import { coinWithBalance, Transaction, TransactionDataBuilder } from '@mysten/sui/transactions'
import { fromBase64, fromHex, SUI_DENY_LIST_OBJECT_ID } from '@mysten/sui/utils'
import type { CctpBurnParams } from './index'
import { SUI_STABLECOIN_HANDLER_ORIGINAL } from './constants'
import { registerPendingBurn } from './pending'
import { burnUnconfirmedError } from './errors'
import {
  assertSuiBridgeProvider,
  assertSuiBuildClient,
  assertSuiExecutionSuccess,
  assertSuiWaitResult,
  getSuiBridgeExecutionClient,
  getSuiExecutionDigest,
  getSuiExecutionTransaction,
  type SuiExecutionResponse
} from '../sui-execution'

type SuiPackages = NonNullable<CctpBurnParams['info']['suiPackages']>

/** Adds the burn commands; exported for tests */
export function buildCctpSuiBurn(tx: Transaction, params: CctpBurnParams): void {
  const { info, source } = params
  const pkgs = info.suiPackages as SuiPackages
  const usdc = source.usdc
  const coin = tx.add(coinWithBalance({ type: usdc, balance: BigInt(info.amount) }))
  const [receipt, burnCoin] = tx.moveCall({
    target: `${pkgs.tokenMessengerMinter}::deposit_for_burn::deposit_for_burn`,
    typeArguments: [usdc],
    arguments: [
      coin,
      tx.pure.u32(info.dstDomain),
      tx.pure.address(info.mintRecipient),
      tx.pure.address(info.destinationCaller),
      tx.pure.u256(BigInt(info.maxFee)),
      tx.pure.u32(info.minFinalityThreshold),
      tx.pure.vector('u8', Array.from(fromHex(info.hookData))),
      tx.object(pkgs.tmmState)
    ]
  })
  const [ticket] = tx.moveCall({
    target: `${pkgs.stablecoinHandler}::handler::burn`,
    arguments: [
      tx.object(pkgs.handlerState),
      receipt,
      burnCoin,
      tx.object(SUI_DENY_LIST_OBJECT_ID),
      tx.object(pkgs.usdcTreasury)
    ]
  })
  tx.moveCall({
    target: `${pkgs.tokenMessengerMinter}::deposit_for_burn::complete_burn`,
    typeArguments: [usdc, `${SUI_STABLECOIN_HANDLER_ORIGINAL}::handler::Auth`],
    arguments: [ticket, tx.object(pkgs.tmmState), tx.object(pkgs.mtState)]
  })
}

function getSimulationFailure(result: SuiExecutionResponse): string | undefined {
  const transaction = getSuiExecutionTransaction(result) as
    | { status?: { success?: boolean; error?: unknown }; effects?: null | { status?: any } }
    | undefined
  const status = transaction?.status ?? transaction?.effects?.status ?? result?.status
  if (status?.success === true || status?.status === 'success') return undefined
  const error = status?.error ?? status
  if (typeof error === 'string') return error
  try {
    return error ? JSON.stringify(error) : 'unknown simulation failure'
  } catch {
    return String(error)
  }
}

export async function burnFromSui(params: CctpBurnParams): Promise<string> {
  const { fromAddress, walletConnection } = params
  const connection = walletConnection.sui
  if (!connection) throw new Error('Sui wallet connection not found')
  const client = connection.provider
  assertSuiBridgeProvider(client)
  const executionClient = getSuiBridgeExecutionClient(client)
  const buildClient = connection.buildClient ?? client
  assertSuiBuildClient(buildClient)

  const tx = new Transaction()
  tx.setSender(fromAddress)
  if (connection.gasBudget !== undefined) tx.setGasBudget(connection.gasBudget)
  buildCctpSuiBurn(tx, params)

  // Build once: the wallet signs exactly the bytes that were simulated
  const bytes = await tx.build({ client: buildClient as any })
  const failure = getSimulationFailure(
    await (buildClient as any).core.simulateTransaction({
      transaction: bytes,
      include: { effects: true }
    })
  )
  if (failure) throw new Error(`CCTP Sui burn simulation failed: ${failure}`)

  const signed: { bytes: string; signature: string } = await connection.signTransaction({
    transaction: Transaction.from(bytes)
  })
  const signedBytes = fromBase64(signed.bytes)
  // The digest follows from the signed bytes: a submit that throws (timeout, dropped
  // connection) may still have reached the validators, so it reports this hash (code review P1-4)
  const sentDigest = TransactionDataBuilder.getDigestFromBytes(signedBytes)
  // Before broadcast: the API can track this digest even if the page dies (code review P1-3)
  await registerPendingBurn({ quoteId: params.info.quoteId, txHash: sentDigest })
  let resp: Awaited<ReturnType<typeof executionClient.executeTransaction>>
  try {
    resp = await executionClient.executeTransaction({
      transaction: signedBytes,
      signatures: [signed.signature],
      include: { effects: true }
    })
  } catch (error) {
    throw burnUnconfirmedError(sentDigest, error)
  }
  // Executed with a failure status: nothing was burned, the error passes through
  assertSuiExecutionSuccess(resp)
  const digest = getSuiExecutionDigest(resp)
  try {
    const waitResult = await executionClient.waitForTransaction({
      digest,
      include: { effects: true }
    })
    assertSuiWaitResult(waitResult)
    assertSuiExecutionSuccess(waitResult)
  } catch (error) {
    throw burnUnconfirmedError(digest, error)
  }
  return digest
}
