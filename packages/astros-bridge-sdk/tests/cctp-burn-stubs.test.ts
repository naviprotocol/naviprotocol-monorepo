import { describe, expect, it } from 'vitest'
import { burnFromSolana } from '../src/providers/cctp/solana'

// Placeholder until the Solana burn lands (S4); it must refuse rather than no-op.
describe('CCTP burn placeholders', () => {
  it('Solana throws CCTP_SOURCE_NOT_SUPPORTED', async () => {
    await expect(burnFromSolana({} as never)).rejects.toMatchObject({
      code: 'CCTP_SOURCE_NOT_SUPPORTED'
    })
  })
})
