#!/usr/bin/env node
// Proves that the built SDKs work with post-quantum (ML-DSA-65) accounts. Keys are throwaway.
//
//   localnet: transactions are executed. Needs `sui start --force-regenesis --with-faucet`.
//   mainnet:  a NAVI deposit is simulated and its signature verified by a node. Nothing is sent.
//
//   pnpm build && node scripts/ml-dsa-e2e.mjs [--only=localnet|mainnet]
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// The aggregator offers every transaction to Shio first. Keep localnet transactions local.
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'shio-sdk'
      ? {
          url: 'data:text/javascript,export async function executeAuction() {}',
          shortCircuit: true
        }
      : next(specifier, context)
})

const LOCALNET_URL = process.env.SUI_LOCALNET_URL ?? 'http://127.0.0.1:9000'
const FAUCET_URL = process.env.SUI_LOCALNET_FAUCET_URL ?? 'http://127.0.0.1:9123'
const MAINNET_URL = process.env.SUI_MAINNET_URL ?? 'https://fullnode.mainnet.sui.io:443'
const ALIAS_STATE = '0xa'
const MLDSA65_FLAG = 0x07

const sui = (path) =>
  import(
    new URL(`../packages/lending/node_modules/@mysten/sui/dist/${path}/index.mjs`, import.meta.url)
  )
const sdk = (name) => import(new URL(`../packages/${name}/dist/index.js`, import.meta.url))

const [
  { SuiGrpcClient },
  { Ed25519Keypair },
  { MLDSA65Keypair },
  { Transaction },
  { requestSuiFromFaucetV2 },
  { fromBase64, SUI_TYPE_ARG },
  { WalletClient, WebSigner },
  { executeTransaction },
  { depositCoinPTB }
] = await Promise.all([
  sui('grpc'),
  sui('keypairs/ed25519'),
  sui('keypairs/mldsa65'),
  sui('transactions'),
  sui('faucet'),
  sui('utils'),
  sdk('wallet-client'),
  sdk('astros-aggregator-sdk'),
  sdk('lending')
])

/** A browser wallet whose account was upgraded: same address, signed by an ML-DSA-65 key. */
class UpgradedAccountSigner extends WebSigner {
  constructor(address, keypair) {
    super(address)
    this.keypair = keypair
  }
  signTransaction(bytes) {
    return this.keypair.signTransaction(bytes)
  }
  signPersonalMessage(bytes) {
    return this.keypair.signPersonalMessage(bytes)
  }
}

async function step(name, run) {
  const detail = await run()
  console.log(`PASS ${name}${detail ? ` (${detail})` : ''}`)
}

async function localnet() {
  const client = new SuiGrpcClient({ network: 'localnet', baseUrl: LOCALNET_URL })
  const fund = async (address) => {
    await requestSuiFromFaucetV2({ host: FAUCET_URL, recipient: address })
    for (let i = 0; i < 50; i++) {
      const { balance } = await client.core.getBalance({ owner: address })
      if (Number(balance.balance) > 0) return
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error(`faucet did not fund ${address}`)
  }
  const walletClient = (signer) =>
    new WalletClient({
      signer,
      configs: { balance: { disableCoinPolling: true } },
      client: { network: 'localnet', grpc: { client } }
    })
  const selfTransfer = (address) => {
    const tx = new Transaction()
    tx.setSender(address)
    tx.transferObjects([tx.splitCoins(tx.gas, [1])], address)
    return tx
  }
  /** Reads the transaction back, so the assertion is about what the chain recorded. */
  const assertExecuted = async (digest, sender) => {
    const { Transaction: executed } = await client.core.waitForTransaction({
      digest,
      include: { transaction: true }
    })
    assert.equal(executed.status.success, true)
    assert.equal(executed.transaction.sender, sender)
    assert.equal(fromBase64(executed.signatures[0])[0], MLDSA65_FLAG)
    return digest
  }

  const keypair = MLDSA65Keypair.generate()
  const address = keypair.toSuiAddress()
  await fund(address)

  await step('localnet: WalletClient executes for an ML-DSA-65 account', async () => {
    const { digest } = await walletClient(keypair).signExecuteTransaction({
      transaction: selfTransfer(address)
    })
    return assertExecuted(digest, address)
  })

  await step('localnet: aggregator executeTransaction works for an ML-DSA-65 account', async () => {
    const { digest } = await executeTransaction(selfTransfer(address), keypair, { client })
    return assertExecuted(digest, address)
  })

  const oldKey = Ed25519Keypair.generate()
  const owner = oldKey.toSuiAddress()
  const newKey = MLDSA65Keypair.generate()
  await fund(owner)

  await step('localnet: an account moved to ML-DSA-65 keeps its address and funds', async () => {
    const run = async (tx) => {
      const result = await client.core.signAndExecuteTransaction({
        transaction: tx,
        signer: oldKey,
        include: { effects: true, objectTypes: true }
      })
      assert.equal(result.$kind, 'Transaction', result.FailedTransaction?.status.error?.message)
      await client.core.waitForTransaction({ digest: result.Transaction.digest })
      return result.Transaction
    }
    const enable = new Transaction()
    enable.moveCall({
      target: '0x2::address_alias::enable',
      arguments: [enable.object(ALIAS_STATE)]
    })
    const { objectTypes } = await run(enable)
    const aliases = Object.keys(objectTypes).find((id) =>
      objectTypes[id].endsWith('::address_alias::AddressAliases')
    )
    const replace = new Transaction()
    replace.moveCall({
      target: '0x2::address_alias::replace_all',
      arguments: [replace.object(aliases), replace.pure.vector('address', [newKey.toSuiAddress()])]
    })
    await run(replace)

    const { digest } = await walletClient(
      new UpgradedAccountSigner(owner, newKey)
    ).signExecuteTransaction({ transaction: selfTransfer(owner) })
    return assertExecuted(digest, owner)
  })

  await step('localnet: the replaced Ed25519 key is rejected and the error surfaces', async () => {
    await assert.rejects(
      walletClient(oldKey).signExecuteTransaction({ transaction: selfTransfer(owner) }),
      /signature|signer|alias/i
    )
  })
}

async function mainnet() {
  const client = new SuiGrpcClient({ network: 'mainnet', baseUrl: MAINNET_URL })
  const keypair = MLDSA65Keypair.generate()
  const address = keypair.toSuiAddress()
  const deposit = async () => {
    const tx = new Transaction()
    tx.setSender(address)
    const [coin] = tx.splitCoins(tx.gas, [10_000_000])
    await depositCoinPTB(tx, SUI_TYPE_ARG, coin, { amount: 10_000_000 })
    return tx
  }

  await step('mainnet: a NAVI SUI deposit simulates for an ML-DSA-65 account', async () => {
    const result = await client.core.simulateTransaction({
      transaction: await deposit(),
      include: { effects: true, events: true }
    })
    assert.equal(result.$kind, 'Transaction', result.FailedTransaction?.status.error?.message)
    const events = result.Transaction.events.map(({ eventType }) => eventType.split('::').pop())
    assert.ok(
      events.some((name) => /deposit/i.test(name)),
      `events: ${events}`
    )
    return `events: ${events.join(', ')}`
  })

  // A gas coin that does not exist: the bytes can be signed and verified but never executed.
  const kind = await (await deposit()).build({ client, onlyTransactionKind: true })
  const tx = Transaction.fromKind(kind)
  tx.setSender(address)
  tx.setGasPrice(1000)
  tx.setGasBudget(50_000_000)
  tx.setGasPayment([
    { objectId: '0x1234', version: '1', digest: '11111111111111111111111111111111' }
  ])
  const { bytes, signature } = await keypair.signTransaction(await tx.build())
  const verify = async (signatureBytes) =>
    (
      await client.signatureVerificationService.verifySignature({
        message: { name: 'TransactionData', value: fromBase64(bytes) },
        signature: { bcs: { value: signatureBytes }, signature: { oneofKind: undefined } },
        address,
        jwks: []
      })
    ).response

  await step('mainnet: a node accepts the ML-DSA-65 signature of that deposit', async () => {
    const { isValid, reason } = await verify(fromBase64(signature))
    assert.equal(isValid, true, reason)
  })

  await step('mainnet: a node refuses the same signature with one bit flipped', async () => {
    const tampered = fromBase64(signature)
    tampered[100] ^= 1
    const { isValid } = await verify(tampered)
    assert.notEqual(isValid, true)
  })
}

const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice('--only='.length)
const suites = { localnet, mainnet }
if (only && !(only in suites)) throw new Error(`--only must be one of ${Object.keys(suites)}`)
for (const [name, run] of Object.entries(suites)) if (!only || only === name) await run()
process.exit(0) // WalletClient keeps timers alive
