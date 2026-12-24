import './fetch'
import { describe, expect, it, vi } from 'vitest'
import type { Signer } from '@mysten/sui/cryptography'
import { Ed25519Keypair } from '@mysten/sui/keypairs/ed25519'
import { MLDSA65Keypair } from '@mysten/sui/keypairs/mldsa65'
import { Transaction } from '@mysten/sui/transactions'
import { verifyTransactionSignature } from '@mysten/sui/verify'
import { WalletClient, WebSigner } from '../src'

function createWalletClient(signer: Signer, executeTransaction: ReturnType<typeof vi.fn>) {
  const walletClient = new WalletClient({
    signer,
    configs: { balance: { disableCoinPolling: true } },
    client: { network: 'mainnet', grpc: { url: 'https://grpc.example' } }
  })
  ;(walletClient.client as any).core = { executeTransaction }
  return walletClient
}

/** Gas is fully specified, so the transaction builds without a node. */
function offlineTransaction() {
  const tx = new Transaction()
  tx.setGasPrice(1000)
  tx.setGasBudget(10_000_000)
  tx.setGasPayment([{ objectId: '0x1', version: '1', digest: '11111111111111111111111111111111' }])
  tx.moveCall({ target: '0x2::clock::timestamp_ms', arguments: [tx.object.clock()] })
  return tx
}

const succeed = () =>
  vi.fn(async () => ({
    $kind: 'Transaction',
    Transaction: { digest: '0xpq', status: { success: true }, events: [], balanceChanges: [] }
  }))

/** An account upgraded to ML-DSA-65 on chain keeps its address, so the key no longer derives it. */
class UpgradedAccountSigner extends WebSigner {
  constructor(
    address: string,
    private keypair: MLDSA65Keypair
  ) {
    super(address)
  }
  signTransaction(bytes: Uint8Array) {
    return this.keypair.signTransaction(bytes)
  }
  signPersonalMessage(bytes: Uint8Array) {
    return this.keypair.signPersonalMessage(bytes)
  }
}

describe('ML-DSA-65 signers', () => {
  it('submits a signature that verifies for the sender', async () => {
    const keypair = MLDSA65Keypair.generate()
    const executeTransaction = succeed()
    const walletClient = createWalletClient(keypair, executeTransaction)

    const result = await walletClient.signExecuteTransaction({ transaction: offlineTransaction() })

    expect(result.digest).toBe('0xpq')
    const [{ transaction, signatures }] = executeTransaction.mock.calls[0] as any
    expect(Transaction.from(transaction).getData().sender).toBe(keypair.toSuiAddress())
    const publicKey = await verifyTransactionSignature(transaction, signatures[0], {
      address: keypair.toSuiAddress()
    })
    expect(publicKey.flag()).toBe(0x07)
  })

  it('keeps the original address as sender for an account upgraded to ML-DSA-65', async () => {
    const address = Ed25519Keypair.generate().toSuiAddress()
    const keypair = MLDSA65Keypair.generate()
    const executeTransaction = succeed()
    const walletClient = createWalletClient(
      new UpgradedAccountSigner(address, keypair),
      executeTransaction
    )

    await walletClient.signExecuteTransaction({ transaction: offlineTransaction() })

    const [{ transaction, signatures }] = executeTransaction.mock.calls[0] as any
    expect(Transaction.from(transaction).getData().sender).toBe(address)
    const publicKey = await verifyTransactionSignature(transaction, signatures[0])
    expect(publicKey.toSuiAddress()).toBe(keypair.toSuiAddress())
  })

  it('surfaces the error of a node that rejects the signature', async () => {
    const executeTransaction = vi.fn(async () => {
      throw new Error('Invalid user signature: unsupported scheme')
    })
    const walletClient = createWalletClient(MLDSA65Keypair.generate(), executeTransaction)

    await expect(
      walletClient.signExecuteTransaction({ transaction: offlineTransaction() })
    ).rejects.toThrow('unsupported scheme')
  })
})
