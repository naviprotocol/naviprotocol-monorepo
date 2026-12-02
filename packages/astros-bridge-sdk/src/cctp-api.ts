/**
 * CCTP endpoints of the bridge API. Kept apart from the providers so the root entry
 * can export them without loading any chain code.
 */
import { apiInstance } from './config'
import type { BridgeSwapTransaction } from './types'

/**
 * Reports a submitted CCTP burn so the bridge API can track it (and claim it on Sui).
 * `swap` already calls this; use it to retry when `swap` returned `cctp.reported === false`.
 * Reporting the same transaction again is accepted.
 */
export async function reportCctpTransaction(quoteId: string, txHash: string): Promise<void> {
  await apiInstance.post('/bridge-swap/cctp/transactions', { quoteId, txHash })
}

/**
 * Asks the bridge API to claim a CCTP transfer into Sui now. Optional: pending claims are
 * also picked up automatically. Returns the transaction's current state.
 */
export async function claim(txHash: string): Promise<BridgeSwapTransaction> {
  const res = await apiInstance.post<{ data: { transaction: BridgeSwapTransaction } }>(
    `/bridge-swap/transaction/${encodeURIComponent(txHash)}/claim`
  )
  return res.data.data.transaction
}
