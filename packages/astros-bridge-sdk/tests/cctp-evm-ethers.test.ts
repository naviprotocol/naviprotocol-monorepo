/**
 * Code review re-check: the real ethers objects, not mocks. A Contract call returns a
 * ContractTransactionResponse with replacement detection off, and wait() throws on a revert.
 */
import { ContractTransactionResponse, Interface, TransactionResponse } from 'ethers'
import { describe, expect, it } from 'vitest'

import { waitForBurn, withReplacementDetection } from '../src/providers/cctp/evm'
import { getUnconfirmedBurnHash } from '../src/providers/cctp/errors'

const FROM = '0x00000000000000000000000000000000000000aa'
const TO = '0x00000000000000000000000000000000000000bb'
const ORIG = `0x${'1'.repeat(64)}`
const NEW = `0x${'2'.repeat(64)}`
const NONCE = 7
const HEAD = 101
const DATA = '0xdeadbeef'

const params = (hash: string) =>
  ({
    blockNumber: null,
    blockHash: null,
    hash,
    index: 0,
    type: 2,
    to: TO,
    from: FROM,
    nonce: NONCE,
    gasLimit: 100000n,
    gasPrice: 1n,
    maxPriorityFeePerGas: 1n,
    maxFeePerGas: 2n,
    maxFeePerBlobGas: null,
    data: DATA,
    value: 0n,
    chainId: 8453n,
    signature: {} as never,
    accessList: null,
    blobVersionedHashes: null,
    authorizationList: null
  }) as never

const receipt = (hash: string, status: number) => ({
  hash,
  status,
  blockNumber: HEAD,
  to: TO,
  from: FROM,
  confirmations: async () => 1
})

/** A chain where ORIG was never mined and NEW (same nonce/data, higher fee) was, at HEAD */
function spedUpChain(newStatus = 1) {
  const provider: Record<string, unknown> = {
    getBlockNumber: async () => HEAD,
    getTransactionCount: async () => NONCE + 1,
    getTransaction: async () => null,
    getTransactionReceipt: async (h: string) => (h === NEW ? receipt(NEW, newStatus) : null),
    getBlock: async (n: number) => {
      const hashes = n === HEAD ? [NEW] : []
      return Object.assign(hashes, {
        getTransaction: async () => replacement
      })
    },
    on: async () => provider,
    off: async () => provider
  }
  const replacement = new TransactionResponse(params(NEW), provider as never)
  const original = new TransactionResponse(params(ORIG), provider as never)
  return { provider, original }
}

const contractTx = (tx: TransactionResponse, provider: unknown) =>
  new ContractTransactionResponse(new Interface([]), provider as never, tx)

describe('real ethers: sped-up burn (P1)', () => {
  it('a bare ContractTransactionResponse never sees the speed-up: it times out on the old hash', async () => {
    const { provider, original } = spedUpChain()
    const error = await waitForBurn(contractTx(original, provider), 50).catch((e) => e)
    expect(getUnconfirmedBurnHash(error)).toBe(ORIG)
  })

  it('with replacement detection re-armed it returns the replacement hash', async () => {
    const { provider, original } = spedUpChain()
    const tx = withReplacementDetection(contractTx(original, provider), HEAD - 1)
    await expect(waitForBurn(tx, 5000)).resolves.toBe(NEW)
  })

  it('a speed-up that was mined and reverted is a plain CCTP_BURN_REVERTED', async () => {
    const { provider, original } = spedUpChain(0)
    const tx = withReplacementDetection(contractTx(original, provider), HEAD - 1)
    const error = await waitForBurn(tx, 5000).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_REVERTED' })
    expect(error.message).toContain(NEW)
    expect(getUnconfirmedBurnHash(error)).toBeUndefined()
  })
})

describe('real ethers: reverted burn (P2)', () => {
  it('wait() throwing CALL_EXCEPTION on a mined revert is CCTP_BURN_REVERTED, not unconfirmed', async () => {
    const provider = {
      getTransactionReceipt: async () => receipt(ORIG, 0)
    }
    const tx = contractTx(new TransactionResponse(params(ORIG), provider as never), provider)
    const error = await waitForBurn(tx, 5000).catch((e) => e)
    expect(error).toMatchObject({ code: 'CCTP_BURN_REVERTED' })
    expect(error.cause).toMatchObject({ code: 'CALL_EXCEPTION' })
    expect(getUnconfirmedBurnHash(error)).toBeUndefined()
  })
})
