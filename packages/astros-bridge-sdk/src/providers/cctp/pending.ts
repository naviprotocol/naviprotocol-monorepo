/**
 * Registers a CCTP burn with the bridge API before it is broadcast (code review P1-3).
 * If the page is closed or killed after broadcast, before the report, the API still finds
 * the burn on chain (EVM: by sender from startBlock; Solana / Sui: by the precomputed hash)
 * and tracks it. Best effort: a failed registration never blocks or fails the burn.
 */
import { apiInstance } from '../../config'

export const CCTP_PENDING_REGISTER_TIMEOUT_MS = 3000

export type CctpPendingRegistration =
  | { quoteId: string; sender: string; startBlock: number }
  | { quoteId: string; txHash: string }

export async function registerPendingBurn(body: CctpPendingRegistration): Promise<boolean> {
  try {
    await apiInstance.post('/bridge-swap/cctp/pending', body, {
      timeout: CCTP_PENDING_REGISTER_TIMEOUT_MS
    })
    return true
  } catch (error) {
    console.warn('[astros-bridge] CCTP pending registration failed', { ...body, error })
    return false
  }
}
