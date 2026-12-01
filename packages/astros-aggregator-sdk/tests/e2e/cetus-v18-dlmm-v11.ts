/**
 * E2E：Cetus integrate v18 + DLMM v11（失败清单 tests/e2e/cetus-v18-dlmm-v11-failure-modes.md）。
 * 全部是主网 simulate（不签名、不广播），发送方是持币的真实地址，打开检查。
 *
 *   A（S1–S3）：SDK 拼的 Cetus CLMM 交易，integrate v18 与 v17 背靠背各 simulate 一次；
 *              两次读到的池子版本相同时，到账必须逐整数相同，且 v18 必须成功。
 *   B（S5）：  同一笔 DLMM 交易换回 v10 必须 abort（确认换包必要；v11 成功由 cetus-dlmm.ts 覆盖）。
 *   C（S6）：  一笔交易两条路由：一条走 Cetus CLMM（v18），一条走 Cetus DLMM（v11），必须成功（无 InvalidLinkage）。
 *   D（S7）：  src 里所有包地址中，找出与 v18 / DLMM v11 共享依赖的包（2026-12-01 只有 Bluefin），
 *              与 Cetus CLMM、DLMM 放进同一笔交易 simulate，必须成功（无 InvalidLinkage）。
 *
 * 用法（在 packages/astros-aggregator-sdk 下）：npx tsx tests/e2e/cetus-v18-dlmm-v11.ts
 * 产物：tests/e2e/reports/cetus-v18-dlmm-v11-<时间>.json；任一项不通过退出码 1。
 */
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { Transaction } from '@mysten/sui/transactions'
import { buildSwapWithoutServiceFee } from '../../src/libs/Aggregator/buildSwapWithoutServiceFee'
import { AggregatorConfig } from '../../src/libs/Aggregator/config'

const GRPC = process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io'
const GQL = process.env.SUI_GRAPHQL_URL || 'https://graphql.mainnet.sui.io/graphql'
const client = new SuiGrpcClient({ baseUrl: GRPC, network: 'mainnet' })
const SENDER =
  process.env.SENDER || '0x60dd01bc037e2c1ea2aaf02187701f9f4453ba323338d2f2f521957065b0984d'
const RECEIVER = '0x000000000000000000000000000000000000000000000000000000000000beef'
const SUI = '0x2::sui::SUI'
const USDC = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'
const CETUS_POOL = '0xb8d7d9e66a60c239e7a60110efcf8de6c705580ed924d0dde141f4a0e2c90105'
const DLMM_POOL = '0x64e590b0e4d4f7dfc7ae9fae8e9983cd80ad83b658d8499bf550a9d4f6667076'
const INTEGRATE_V17 = '0x9ee0534b703b14457aee7698ea3a07a5080f954ed2b7e9910fbb7a55506824fa'
const INTEGRATE_V18 = '0x664e941873ab88f2564ee7a4b1367d4bea554d0a6a6a7328142c02b5fc82fc78'
const DLMM_V10 = '0x6b989f9b05bd11a00f1c7779443d66802c5e71631f59e87be5d2a616991f151e'
const DLMM_V11 = '0xd556a2571807fd67c1ad2aacd8f599db71da558edaef992caa64de96f5ce3cb5'
const GAS_BUDGET = 2_000_000_000n
const HERE = dirname(fileURLToPath(import.meta.url))

const norm = (t: string) => t.replace(/^0x0*([0-9a-f]+)::/i, '0x$1::').toLowerCase()
const short = (a: string) => a.slice(0, 10)

async function gql(query: string): Promise<any> {
  const res = await fetch(GQL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'navi-ag-e2e/1.0' },
    body: JSON.stringify({ query })
  })
  const body: any = await res.json()
  if (body.errors) throw new Error(JSON.stringify(body.errors).slice(0, 300))
  return body.data
}

async function poolType(id: string): Promise<string> {
  const res: any = await client.core.getObject({ objectId: id })
  return String(res.object.type)
}

function typeArgs(type: string): string[] {
  return type
    .slice(type.indexOf('<') + 1, type.lastIndexOf('>'))
    .split(',')
    .map((s) => s.trim())
}

function hop(
  provider: string,
  id: string,
  type: string,
  from: string,
  target: string,
  amount: bigint
) {
  const ta = typeArgs(type)
  return {
    id,
    provider,
    from,
    target,
    a2b: norm(ta[0]) === norm(from),
    type,
    fee_rate: 0,
    amount_in: amount.toString(),
    amount_out: '0',
    info_for_ptb: { typeArguments: ta }
  }
}

function quoteOf(from: string, target: string, routes: { hop: any; amount: bigint }[]) {
  const total = routes.reduce((s, r) => s + r.amount, 0n)
  return {
    from,
    target,
    amount_in: total.toString(),
    amount_out: '0',
    is_accurate: false,
    routes: routes.map((r) => ({ amount_in: r.amount.toString(), amount_out: '0', path: [r.hop] })),
    dexList: []
  } as any
}

async function simulate(from: string, target: string, quote: any, watch: string[]) {
  const tx = new Transaction()
  tx.setSender(SENDER)
  tx.setGasBudget(GAS_BUDGET)
  const total = BigInt(quote.amount_in)
  if (norm(from) !== norm(SUI)) throw new Error('only SUI input is used here')
  const coinIn = tx.splitCoins(tx.gas, [tx.pure.u64(total)])
  const out = await buildSwapWithoutServiceFee(SENDER, tx, coinIn as any, quote, 0, 0, false)
  tx.transferObjects([out as any], RECEIVER)
  const sim: any = await client.core.simulateTransaction({
    transaction: tx,
    include: { effects: true, balanceChanges: true }
  } as any)
  const s = sim.Transaction ?? sim.FailedTransaction
  const ok = Boolean(s?.status?.success)
  const objs = [
    ...(s?.effects?.changedObjects ?? []),
    ...(s?.effects?.unchangedConsensusObjects ?? [])
  ]
  const versions: Record<string, string | null> = {}
  for (const id of watch) {
    const o = objs.find((x: any) => x.objectId === id)
    versions[id] = o ? String(o.inputVersion ?? o.version) : null
  }
  const received = (sim.balanceChanges ?? s?.balanceChanges ?? [])
    .filter((c: any) => norm(c.coinType) === norm(target) && c.address === RECEIVER)
    .reduce((t: bigint, c: any) => t + BigInt(c.amount), 0n)
  return {
    ok,
    error: ok ? null : JSON.stringify(s?.status?.error ?? sim).slice(0, 500),
    versions,
    received: received.toString()
  }
}

async function withPackage<T>(
  key: 'cetusPackageId' | 'cetusDlmmPublishedAt',
  value: string,
  fn: () => Promise<T>
) {
  const cfg = AggregatorConfig as any
  const prev = cfg[key]
  cfg[key] = value
  try {
    return await fn()
  } finally {
    cfg[key] = prev
  }
}

/** A：v18 vs v17，同一池子版本下到账相同 */
async function caseA(type: string) {
  const rows: any[] = []
  const cases: [string, bigint][] = [
    ['SUI->USDC 5 SUI', 5n * 10n ** 9n],
    ['SUI->USDC 3000 SUI', 3_000n * 10n ** 9n],
    ['SUI->USDC 100000 SUI', 100_000n * 10n ** 9n]
  ]
  for (const [name, amount] of cases) {
    let row: any = null
    for (let attempt = 1; attempt <= 5 && !row; attempt++) {
      const quote = quoteOf(SUI, USDC, [
        { hop: hop('cetus', CETUS_POOL, type, SUI, USDC, amount), amount }
      ])
      const v18 = await withPackage('cetusPackageId', INTEGRATE_V18, () =>
        simulate(SUI, USDC, quote, [CETUS_POOL])
      )
      const v17 = await withPackage('cetusPackageId', INTEGRATE_V17, () =>
        simulate(SUI, USDC, quote, [CETUS_POOL])
      )
      const samePool =
        v18.versions[CETUS_POOL] !== null && v18.versions[CETUS_POOL] === v17.versions[CETUS_POOL]
      if (v18.ok && v17.ok && !samePool && attempt < 5) continue
      row = {
        case: name,
        attempt,
        v18,
        v17,
        samePoolVersion: samePool,
        pass: v18.ok && v17.ok && samePool && v17.received === v18.received
      }
    }
    rows.push(row)
    console.log(
      `A ${name}: v18 ${row.v18.ok ? row.v18.received : 'FAIL ' + row.v18.error} | v17 ${row.v17.ok ? row.v17.received : 'FAIL'} | samePool=${row.samePoolVersion} ${row.pass ? 'PASS' : 'FAIL'}`
    )
  }
  return rows
}

/** B：DLMM 换回 v10 必须 abort */
async function caseB(type: string) {
  const amount = 5n * 10n ** 9n
  const quote = quoteOf(SUI, USDC, [
    { hop: hop('cetusDlmm', DLMM_POOL, type, SUI, USDC, amount), amount }
  ])
  const v10 = await withPackage('cetusDlmmPublishedAt', DLMM_V10, () =>
    simulate(SUI, USDC, quote, [DLMM_POOL])
  )
  const v11 = await withPackage('cetusDlmmPublishedAt', DLMM_V11, () =>
    simulate(SUI, USDC, quote, [DLMM_POOL])
  )
  const row = { case: 'SUI->USDC 5 SUI', v10, v11, pass: !v10.ok && v11.ok }
  console.log(
    `B v10 ${v10.ok ? 'OK(unexpected)' : 'abort'} | v11 ${v11.ok ? v11.received : 'FAIL ' + v11.error} ${row.pass ? 'PASS' : 'FAIL'}`
  )
  return row
}

/** C：一笔交易里 CLMM v18 + DLMM v11 */
async function caseC(cetusType: string, dlmmType: string) {
  const a = 200n * 10n ** 9n
  const b = 50n * 10n ** 9n
  const quote = quoteOf(SUI, USDC, [
    { hop: hop('cetus', CETUS_POOL, cetusType, SUI, USDC, a), amount: a },
    { hop: hop('cetusDlmm', DLMM_POOL, dlmmType, SUI, USDC, b), amount: b }
  ])
  const r = await simulate(SUI, USDC, quote, [CETUS_POOL, DLMM_POOL])
  const row = { case: 'SUI->USDC 200 via Cetus CLMM + 50 via DLMM', ...r, pass: r.ok }
  console.log(`C mixed ${r.ok ? r.received : 'FAIL ' + r.error} ${row.pass ? 'PASS' : 'FAIL'}`)
  return row
}

/**
 * D：先找出 SDK 里与 integrate v18 / DLMM v11 共享依赖（按原始包 id）的其他包；GraphQL 的 linkage 版本号不可靠
 * （它把 2026-09 发布的 integrate v17 报成链接 CLMM v16），所以版本冲突不靠静态比对，而是把这些包与 Cetus CLMM / DLMM
 * 放进同一笔交易实际 simulate。2026-12-01 共享依赖的只有 Bluefin（integer-mate 0x714a63a0）；出现新的共享包时本项失败，
 * 需要把它加进混合交易。
 */
const TESTED_SHARERS = new Set([AggregatorConfig.bluefinPackageId])
const BLUEFIN_POOL = '0x15dbcac854b1fc68fc9467dbd9ab34270447aabd8cc0e04a5864d95ccb86b74a'

async function caseD(cetusType: string, dlmmType: string) {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f)
      if (statSync(p).isDirectory()) walk(p)
      else if (p.endsWith('.ts')) files.push(p)
    }
  }
  walk(join(HERE, '../../src'))
  const addrs = new Set<string>()
  for (const f of files)
    for (const m of readFileSync(f, 'utf8').matchAll(/0x[0-9a-f]{64}/g)) addrs.add(m[0])
  const deps = async (a: string): Promise<string[] | null> => {
    const d = await gql(`{ package(address:"${a}"){ linkage{ originalId } } }`)
    return d.package
      ? d.package.linkage
          .map((l: any) => l.originalId)
          .filter((o: string) => !/^0x0{63}[0-9a-f]$/.test(o))
      : null
  }
  const cetusDeps = new Set([
    ...((await deps(INTEGRATE_V18)) ?? []),
    ...((await deps(DLMM_V11)) ?? [])
  ])
  const sharers: { address: string; shared: string[] }[] = []
  for (const a of addrs) {
    if ([INTEGRATE_V18, DLMM_V11, INTEGRATE_V17, DLMM_V10].includes(a)) continue
    const d = await deps(a)
    const shared = (d ?? []).filter((o) => cetusDeps.has(o))
    if (shared.length) sharers.push({ address: a, shared })
  }
  const untested = sharers.filter((x) => !TESTED_SHARERS.has(x.address))

  const bluefinType = await poolType(BLUEFIN_POOL)
  const [x, y, z] = [150n * 10n ** 9n, 100n * 10n ** 9n, 50n * 10n ** 9n]
  const quote = quoteOf(SUI, USDC, [
    { hop: hop('cetus', CETUS_POOL, cetusType, SUI, USDC, x), amount: x },
    { hop: hop('bluefin', BLUEFIN_POOL, bluefinType, SUI, USDC, y), amount: y },
    { hop: hop('cetusDlmm', DLMM_POOL, dlmmType, SUI, USDC, z), amount: z }
  ])
  const mixed = await simulate(SUI, USDC, quote, [CETUS_POOL, BLUEFIN_POOL, DLMM_POOL])
  const row = {
    cetusDeps: [...cetusDeps],
    sharers,
    untested,
    mixed: { case: 'SUI->USDC 150 Cetus CLMM + 100 Bluefin + 50 DLMM', ...mixed },
    pass: untested.length === 0 && mixed.ok
  }
  console.log(
    `D sharers ${JSON.stringify(sharers.map((s) => [short(s.address), s.shared.map(short)]))} untested ${untested.length}; mixed ${mixed.ok ? mixed.received : 'FAIL ' + mixed.error} ${row.pass ? 'PASS' : 'FAIL'}`
  )
  return row
}

;(async () => {
  console.log(
    `sender ${SENDER}; config cetus ${short(AggregatorConfig.cetusPackageId)} dlmm ${short(AggregatorConfig.cetusDlmmPublishedAt)}`
  )
  const cetusType = await poolType(CETUS_POOL)
  const dlmmType = await poolType(DLMM_POOL)
  const a = await caseA(cetusType)
  const b = await caseB(dlmmType)
  const c = await caseC(cetusType, dlmmType)
  const d = await caseD(cetusType, dlmmType)
  const pass = a.every((r) => r.pass) && b.pass && c.pass && d.pass
  const dir = join(HERE, 'reports')
  mkdirSync(dir, { recursive: true })
  const file = join(
    dir,
    `cetus-v18-dlmm-v11-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
  )
  writeFileSync(
    file,
    JSON.stringify({ sender: SENDER, cetusType, dlmmType, a, b, c, d, pass }, null, 1)
  )
  console.log('report', file, pass ? 'PASS' : 'FAIL')
  process.exit(pass ? 0 : 1)
})()
