import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MLDSA65Keypair } from '@mysten/sui/keypairs/mldsa65'
import { Transaction } from '@mysten/sui/transactions'
import { verifyTransactionSignature } from '@mysten/sui/verify'

const { executeAuction } = vi.hoisted(() => ({ executeAuction: vi.fn() }))
vi.mock('shio-sdk', () => ({ executeAuction }))

import { executeTransaction } from '../src/astros-sdk'

const keypair = MLDSA65Keypair.generate()

/** Gas is fully specified, so the transaction builds without a node. */
function offlineTransaction() {
  const tx = new Transaction()
  tx.setSender(keypair.toSuiAddress())
  tx.setGasPrice(1000)
  tx.setGasBudget(10_000_000)
  tx.setGasPayment([{ objectId: '0x1', version: '1', digest: '11111111111111111111111111111111' }])
  tx.moveCall({ target: '0x2::clock::timestamp_ms', arguments: [tx.object.clock()] })
  return tx
}

describe('executeTransaction with an ML-DSA-65 signer', () => {
  beforeEach(() => {
    executeAuction.mockReset().mockResolvedValue(undefined)
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => vi.restoreAllMocks())

  it.each([
    ['accepts', () => Promise.resolve()],
    ['refuses', () => Promise.reject(new Error('unsupported signature'))]
  ])('submits a valid signature when Shio %s it', async (_, auction) => {
    executeAuction.mockImplementation(auction)
    const execute = vi.fn(async () => ({
      $kind: 'Transaction',
      Transaction: { digest: '0xpq', status: { success: true }, events: [], balanceChanges: [] }
    }))

    const result = await executeTransaction(offlineTransaction(), keypair, {
      client: { core: { executeTransaction: execute } } as any
    })

    expect(result.digest).toBe('0xpq')
    const [{ transaction, signatures }] = execute.mock.calls[0] as any
    const publicKey = await verifyTransactionSignature(transaction, signatures[0], {
      address: keypair.toSuiAddress()
    })
    expect(publicKey.flag()).toBe(0x07)
  })

  it('surfaces the error of a node that rejects the signature', async () => {
    const execute = vi.fn(async () => {
      throw new Error('Invalid user signature: unsupported scheme')
    })
    await expect(
      executeTransaction(offlineTransaction(), keypair, {
        client: { core: { executeTransaction: execute } } as any
      })
    ).rejects.toThrow('unsupported scheme')
  })
})
