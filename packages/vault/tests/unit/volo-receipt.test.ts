import { bcs } from '@mysten/sui/bcs'
import { ObjectError } from '@mysten/sui/client'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { describe, expect, it, vi } from 'vitest'
import { getVaultReceipts, ReceiptStruct } from '../../src/protocols/volo/receipt'
import type { Vault } from '../../src/types'

vi.mock('../../src/protocols/volo/utils', () => ({ checkVault: vi.fn() }))

const vault = { id: '0x1', volo: {} } as Vault
const OWNER = '0x5'

/** The real client on top of a faked ledger, so errors are the ones `@mysten/sui` creates. */
function clientWithReceiptState(result: unknown) {
  const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: 'https://grpc.example' })
  vi.spyOn(client, 'listOwnedObjects').mockResolvedValue({
    objects: [
      {
        objectId: '0x9',
        content: ReceiptStruct.serialize({ id: '0x9', vaultId: vault.id }).toBytes()
      }
    ],
    hasNextPage: false,
    cursor: null
  } as never)
  vi.spyOn(client, 'getObject').mockResolvedValue({
    object: { json: { receipts: { id: '0x3' }, locking_time_for_withdraw: '0' } }
  } as never)
  vi.spyOn(client.ledgerService, 'batchGetObjects').mockResolvedValue({
    response: { objects: [{ result }] }
  } as never)
  return client
}

const rpcError = (code: number, message: string) => ({
  oneofKind: 'error',
  error: { code, message, details: [] }
})

describe('Volo receipt state errors', () => {
  it('reads a receipt without a table entry as empty', async () => {
    const client = clientWithReceiptState(rpcError(5, 'Object 0x7 not found'))

    // Guards the contract this relies on: a missing field is a structured not-found.
    await expect(
      client.getDynamicField({
        parentId: '0x3',
        name: { type: 'address', bcs: bcs.Address.serialize('0x9').toBytes() }
      })
    ).rejects.toSatisfy((error) => error instanceof ObjectError && error.reason === 'notFound')

    await expect(getVaultReceipts(vault, OWNER, { client })).resolves.toMatchObject([
      { status: 0, shares: 0n, pendingWithdrawShares: 0n }
    ])
  })

  it.each([7, 13, 14])(
    'rejects status %s even if the message says not found, so funds never read as empty',
    async (code) => {
      const client = clientWithReceiptState(rpcError(code, 'Object 0x7 not found'))
      await expect(getVaultReceipts(vault, OWNER, { client })).rejects.toMatchObject({
        code: 'CHAIN_QUERY_FAILED'
      })
    }
  )

  it('rejects when the node is unreachable', async () => {
    const client = clientWithReceiptState(undefined)
    vi.mocked(client.ledgerService.batchGetObjects).mockRejectedValue(new Error('not found'))
    await expect(getVaultReceipts(vault, OWNER, { client })).rejects.toMatchObject({
      code: 'CHAIN_QUERY_FAILED'
    })
  })
})
