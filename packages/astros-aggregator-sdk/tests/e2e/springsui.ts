/**
 * SpringSui（Dex.SPRINGSUI）SDK E2E：SDK 拼的交易与"直接调协议入口 liquid_staking::mint / redeem<LST>"的参考交易
 * 在同一状态下 simulate，用户实际到账必须逐整数相等（证明 moveCall 目标、参数顺序、对象 ID 取自 hop.id、类型参数取自 hop 的非 SUI 一侧都对）。
 * 只读模拟，不签名不上链。后端算价器与链上逐整数一致的证明在 dex-aggregator-backend 的 tests/e2e/springSui/。
 *
 * 用例（报价是手工构造的单路由，minAmountOut = 0）：
 *   SUI→sSUI→SUI 10 SUI          mint + redeem（sSUI 的 sui_pool 很小，redeem 走验证人路径）
 *   SUI→sSUI 500 SUI             mint
 *   SUI→sSUI→SUI 5,000 SUI       大额 redeem（验证人 inactive + active）
 *   SUI→lofiSUI→SUI 10 SUI       另一个 LST（对象、类型参数都换）
 *   SUI→xSUI 100 SUI             第三个 LST
 *   contracts 下发 v10            报价带 contracts.items.springSui = v10：来源校验通过，照常成交
 *
 * 用法：npx tsx tests/e2e/springsui.ts   产物：tests/e2e/reports/springsui-<时间>.json；有失败退出码 1。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { Transaction } from '@mysten/sui/transactions'
import { buildSwapWithoutServiceFee } from '../../src/libs/Aggregator/buildSwapWithoutServiceFee'
import { AggregatorConfig as C } from '../../src/libs/Aggregator/config'

const GRPC = process.env.SUI_GRPC_URL || 'https://fullnode.mainnet.sui.io'
const client = new SuiGrpcClient({ baseUrl: GRPC, network: 'mainnet' })
const SENDER =
  process.env.SENDER || '0x60dd01bc037e2c1ea2aaf02187701f9f4453ba323338d2f2f521957065b0984d'
const MAX_ATTEMPTS = 5
const RECEIVER = '0x000000000000000000000000000000000000000000000000000000000000beef'
const SUI = '0x2::sui::SUI'
const LST = {
  sSUI: {
    info: '0x15eda7330c8f99c30e430b4d82fd7ab2af3ead4ae17046fcb224aa9bad394f6b',
    type: '0x83556891f4a0f233ce7b05cfe7f957d4020492a34f5405b2cb9377d060bef4bf::spring_sui::SPRING_SUI'
  },
  lofiSUI: {
    info: '0xeb784ecfc02515248b71f45b069310592e07f934107a0377cc5919200288e513',
    type: '0xc5c4bc11427315926cf0cc284504d8e5693a10da75500a5198bdee23f47f4254::lofi_sui::LOFI_SUI'
  },
  xSUI: {
    info: '0x0431232199873db77a92aa645cd43521437e9cc5c6fff07fd03edb88afe0b25a',
    type: '0x2b6602099970374cf58a2a1b9d96f005fccceb81e92eb059873baf420eb6c717::x_sui::X_SUI'
  }
}
const norm = (t: string) => t.replace(/^0x0*([0-9a-f]+)::/i, '0x$1::').toLowerCase()

type Hop = { info: string; from: string; target: string; a2b: boolean; lst: string }
const hop = (h: Hop) => ({
  id: h.info,
  type: `${C.springSuiPackageId}::liquid_staking::LiquidStakingInfo<${h.lst}>`,
  provider: 'springSui',
  from: h.from,
  target: h.target,
  a2b: h.a2b,
  fee_rate: 0,
  amount_in: 0,
  amount_out: 0,
  info_for_ptb: { typeArguments: [h.lst] }
})
const mintHop = (l: { info: string; type: string }): Hop => ({
  info: l.info,
  from: SUI,
  target: l.type,
  a2b: true,
  lst: l.type
})
const redeemHop = (l: { info: string; type: string }): Hop => ({
  info: l.info,
  from: l.type,
  target: SUI,
  a2b: false,
  lst: l.type
})

/** 参考交易：直接调协议入口（与后端算价器对照的同一组入口） */
function referenceCall(tx: Transaction, h: Hop, coin: any): any {
  return h.a2b
    ? tx.moveCall({
        target: `${C.springSuiPackageId}::liquid_staking::mint`,
        typeArguments: [h.lst],
        arguments: [tx.object(h.info), tx.object('0x5'), coin]
      })[0]
    : tx.moveCall({
        target: `${C.springSuiPackageId}::liquid_staking::redeem`,
        typeArguments: [h.lst],
        arguments: [tx.object(h.info), coin, tx.object('0x5')]
      })[0]
}

const STATE_IDS = Object.values(LST).map((l) => l.info)
function versions(effects: any): Record<string, string> {
  const out: Record<string, string> = {}
  for (const o of [
    ...(effects?.changedObjects ?? []),
    ...(effects?.unchangedConsensusObjects ?? [])
  ])
    if (STATE_IDS.includes(o.objectId)) out[o.objectId] = String(o.inputVersion ?? o.version)
  return out
}

;(async () => {
  const cases: { name: string; target: string; amount: bigint; hops: Hop[]; contracts?: any }[] = [
    {
      name: 'SUI->sSUI->SUI 10 SUI',
      target: SUI,
      amount: 10n ** 10n,
      hops: [mintHop(LST.sSUI), redeemHop(LST.sSUI)]
    },
    {
      name: 'SUI->sSUI 500 SUI',
      target: LST.sSUI.type,
      amount: 5n * 10n ** 11n,
      hops: [mintHop(LST.sSUI)]
    },
    {
      name: 'SUI->sSUI->SUI 5000 SUI',
      target: SUI,
      amount: 5n * 10n ** 12n,
      hops: [mintHop(LST.sSUI), redeemHop(LST.sSUI)]
    },
    {
      name: 'SUI->lofiSUI->SUI 10 SUI',
      target: SUI,
      amount: 10n ** 10n,
      hops: [mintHop(LST.lofiSUI), redeemHop(LST.lofiSUI)]
    },
    {
      name: 'SUI->xSUI 100 SUI',
      target: LST.xSUI.type,
      amount: 10n ** 11n,
      hops: [mintHop(LST.xSUI)]
    },
    {
      name: 'contracts v10 delivered',
      target: SUI,
      amount: 10n ** 10n,
      hops: [mintHop(LST.sSUI), redeemHop(LST.sSUI)],
      contracts: { v: 1, items: { springSui: { package: C.springSuiPackageId, api: 1 } } }
    }
  ]
  const rows: any[] = []
  let failed = 0
  for (const c of cases) {
    const quote: any = {
      from: SUI,
      target: c.target,
      amount_in: c.amount.toString(),
      amount_out: '0',
      is_accurate: false,
      routes: [{ amount_in: Number(c.amount), amount_out: 0, path: c.hops.map(hop) }],
      ...(c.contracts ? { contracts: c.contracts } : {})
    }
    let row: any
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const tx = new Transaction()
      tx.setSender(SENDER)
      tx.setGasBudget(2_000_000_000n)
      const out = await buildSwapWithoutServiceFee(
        SENDER,
        tx,
        tx.splitCoins(tx.gas, [tx.pure.u64(c.amount)]) as any,
        quote,
        0,
        0,
        false
      )
      tx.transferObjects([out as any], RECEIVER)
      const ref = new Transaction()
      ref.setSender(SENDER)
      let coin: any = ref.splitCoins(ref.gas, [ref.pure.u64(c.amount)])
      for (const h of c.hops) coin = referenceCall(ref, h, coin)
      ref.moveCall({ target: '0x2::coin::value', typeArguments: [c.target], arguments: [coin] })
      ref.transferObjects([coin], RECEIVER)
      const [sdkSim, refSim]: any[] = await Promise.all([
        client.core.simulateTransaction({
          transaction: tx,
          checksEnabled: true,
          include: { effects: true, balanceChanges: true }
        } as any),
        client.core.simulateTransaction({
          transaction: ref,
          checksEnabled: false,
          include: { effects: true, commandResults: true }
        } as any)
      ])
      const s = sdkSim.Transaction ?? sdkSim.FailedTransaction
      const r = refSim.Transaction ?? refSim.FailedTransaction
      row = { case: c.name, sdkOk: Boolean(s?.status?.success), refOk: Boolean(r?.status?.success) }
      if (!row.sdkOk) row.sdkError = JSON.stringify(s?.status?.error).slice(0, 300)
      if (!row.refOk) row.refError = JSON.stringify(r?.status?.error).slice(0, 300)
      row.received = (sdkSim.balanceChanges ?? s?.balanceChanges ?? [])
        .filter((b: any) => norm(b.coinType) === norm(c.target) && b.address === RECEIVER)
        .reduce((t: bigint, b: any) => t + BigInt(b.amount), 0n)
        .toString()
      if (row.refOk) {
        const vi = refSim.commandResults.length - 2
        row.reference = Buffer.from(refSim.commandResults[vi].returnValues[0].bcs)
          .readBigUInt64LE(0)
          .toString()
      }
      const vs = versions(s?.effects)
      const vr = versions(r?.effects)
      row.sameState = Object.keys(vs).length > 0 && Object.keys(vs).every((k) => vs[k] === vr[k])
      row.result =
        !row.sdkOk || !row.refOk
          ? 'fail'
          : !row.sameState
            ? 'state_moved'
            : row.received === row.reference
              ? 'pass'
              : 'fail'
      row.attempts = attempt
      if (row.result !== 'state_moved') break
    }
    if (row.result === 'state_moved') row.result = 'fail_state_moved'
    if (row.result !== 'pass') failed++
    rows.push(row)
    console.log(
      `${row.result.toUpperCase().padEnd(16)} ${c.name.padEnd(28)} received=${row.received} reference=${row.reference ?? row.refError}${row.sdkError ? ` sdkErr=${row.sdkError.slice(0, 200)}` : ''}`
    )
  }
  mkdirSync('tests/e2e/reports', { recursive: true })
  const file = `tests/e2e/reports/springsui-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
  writeFileSync(file, JSON.stringify({ sender: SENDER, rows }, null, 1))
  console.log(`${rows.length - failed}/${rows.length} pass -> ${file}`)
  process.exit(failed ? 1 : 0)
})()
