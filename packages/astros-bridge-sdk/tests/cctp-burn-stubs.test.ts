import { describe, expect, it } from 'vitest'
import { burnFromEvm } from '../src/providers/cctp/evm'
import { burnFromSolana } from '../src/providers/cctp/solana'
import { burnFromSui } from '../src/providers/cctp/sui'

// Placeholders until the per-chain burns land (S2–S4); they must refuse rather than no-op.
describe('CCTP burn placeholders', () => {
  it.each([
    ['EVM', burnFromEvm],
    ['Solana', burnFromSolana],
    ['Sui', burnFromSui]
  ])('%s throws CCTP_SOURCE_NOT_SUPPORTED', async (_, burn) => {
    await expect(burn({} as never)).rejects.toMatchObject({ code: 'CCTP_SOURCE_NOT_SUPPORTED' })
  })
})
