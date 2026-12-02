import type { CctpBurnParams } from './index'

/** Burns USDC on a Solana source chain and returns the transaction hash. Implemented in a later step. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function burnFromSolana(params: CctpBurnParams): Promise<string> {
  throw Object.assign(new Error('CCTP from Solana is not supported yet'), {
    code: 'CCTP_SOURCE_NOT_SUPPORTED'
  })
}
