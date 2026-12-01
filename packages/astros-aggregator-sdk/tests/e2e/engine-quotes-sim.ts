/**
 * E2E：后端新引擎在真实状态上给的报价，用本 SDK 拼交易，在主网 simulate（不签名、不广播），比较到账与报价。
 * 覆盖 cetus-v18-dlmm-v11-failure-modes.md S1–S3、S7、S8 在真实多路由上的组合（Cetus integrate v18、Aftermath v5、
 * afSUI / stSUI / haSUI 等），以及后端引擎按 clmm 16 计的子对象预算在链上是否够用（S11：超限会 abort）。
 *
 * 报价来自 dex-aggregator-backend：
 *   npx tsx tests/e2e/router/dump-engine-quotes.ts ...   → tests/e2e/router/reports/engine-quotes-<时间>.json
 * 用法（在 packages/astros-aggregator-sdk 下）：npx tsx tests/e2e/engine-quotes-sim.ts <engine-quotes.json>
 *   SENDER 覆盖发送方（默认地址持有 SUI / USDC；输入币只能是这两种）
 *
 * 判定：每个报价都能执行（无 abort / InvalidLinkage / 子对象超限）；到账与报价的偏差单独记录
 * （报价读的是 checkpoint 状态，simulate 在最新状态上，相隔几分钟，偏差应在几个 bp 内）。
 * 产物：tests/e2e/reports/engine-quotes-sim-<时间>.json；有交易失败时退出码 1。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { Transaction, coinWithBalance } from '@mysten/sui/transactions'
import { buildSwapWithoutServiceFee } from '../../src/libs/Aggregator/buildSwapWithoutServiceFee'
import { AggregatorConfig } from '../../src/libs/Aggregator/config'

const HERE = dirname(fileURLToPath(import.meta.url))
const GRPC = process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io'
const client = new SuiGrpcClient({ baseUrl: GRPC, network: 'mainnet' })
const SENDER =
  process.env.SENDER || '0x60dd01bc037e2c1ea2aaf02187701f9f4453ba323338d2f2f521957065b0984d'
const RECEIVER = '0x000000000000000000000000000000000000000000000000000000000000beef'
const SUI = '0x2::sui::SUI'
const GAS_BUDGET = 3_000_000_000n

const norm = (t: string) => t.replace(/^0x0*([0-9a-f]+)::/i, '0x$1::').toLowerCase()
const bp = (a: bigint, b: bigint) => (b === 0n ? null : Number(((a - b) * 1_000_000n) / b) / 100)

async function simulate(from: string, target: string, amount: bigint, quote: any) {
  const tx = new Transaction()
  tx.setSender(SENDER)
  tx.setGasBudget(GAS_BUDGET)
  const coinIn =
    norm(from) === norm(SUI)
      ? tx.splitCoins(tx.gas, [tx.pure.u64(amount)])
      : tx.add(coinWithBalance({ type: from, balance: amount }))
  const out = await buildSwapWithoutServiceFee(SENDER, tx, coinIn as any, quote, 0, 0, false)
  tx.transferObjects([out as any], RECEIVER)
  const sim: any = await client.core.simulateTransaction({
    transaction: tx,
    include: { effects: true, balanceChanges: true }
  } as any)
  const s = sim.Transaction ?? sim.FailedTransaction
  const ok = Boolean(s?.status?.success)
  const received = (sim.balanceChanges ?? s?.balanceChanges ?? [])
    .filter((c: any) => norm(c.coinType) === norm(target) && c.address === RECEIVER)
    .reduce((t: bigint, c: any) => t + BigInt(c.amount), 0n)
  return { ok, error: ok ? null : JSON.stringify(s?.status?.error ?? sim).slice(0, 600), received }
}

;(async () => {
  const input = process.argv[2]
  if (!input) throw new Error('usage: engine-quotes-sim.ts <engine-quotes.json>')
  const dump = JSON.parse(readFileSync(input, 'utf8'))
  console.log(
    `quotes from cp ${dump.cp}; sender ${SENDER}; cetus ${AggregatorConfig.cetusPackageId.slice(0, 10)} dlmm ${AggregatorConfig.cetusDlmmPublishedAt.slice(0, 10)}`
  )
  const rows: any[] = []
  let failed = 0
  for (const r of dump.rows) {
    if (!r.quote) {
      rows.push({ pair: r.pair, usd: r.usd, skipped: r.error ?? 'no quote' })
      continue
    }
    const quoted = BigInt(r.quote.amount_out)
    const sim = await simulate(r.from, r.target, BigInt(r.amount), r.quote)
    if (!sim.ok) failed++
    const row = {
      pair: r.pair,
      usd: r.usd,
      providers: r.providers,
      routes: r.quote.routes.length,
      hops: r.quote.routes.reduce((n: number, x: any) => n + x.path.length, 0),
      quoted: quoted.toString(),
      received: sim.received.toString(),
      receivedVsQuoteBp: sim.ok ? bp(sim.received, quoted) : null,
      ok: sim.ok,
      error: sim.error
    }
    rows.push(row)
    console.log(
      `${row.pair} $${row.usd} [${row.providers.join(',')}] ${row.routes} routes/${row.hops} hops: ${sim.ok ? `received ${row.received} vs quote ${row.quoted} (${row.receivedVsQuoteBp} bp)` : 'FAIL ' + sim.error}`
    )
  }
  const dir = join(HERE, 'reports')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `engine-quotes-sim-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  writeFileSync(
    file,
    JSON.stringify(
      { source: input.split('/').pop(), cp: dump.cp, sender: SENDER, rows, failed },
      null,
      1
    )
  )
  console.log('report', file, failed ? `FAIL (${failed})` : 'PASS')
  process.exit(failed ? 1 : 0)
})()
