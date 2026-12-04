// Principal coin choice on real mainnet positions: add_principal (inputCoinType), remove_principal
// and close (outputCoinType), each paid in SUI and in vSUI, on the main and isolated vSUI/SUI
// strategies. quote -> buildPTB -> unsigned simulation only: no private key, signing or broadcast.
//
//   pnpm --filter @naviprotocol/multiply build
//   pnpm --filter @naviprotocol/multiply test:e2e:principal-coin
//
// Env: MULTIPLY_E2E_ADDRESS (default: the shared test wallet), MULTIPLY_E2E_OUT (default:
// <repo>/artifacts/multiply-principal-coin), SUI_GRPC_URL, MULTIPLY_E2E_PACKAGE (a dist entry).
// The wallet holds no vSUI, so the vSUI add_principal stakes wallet SUI through Volo earlier in the
// same PTB and supplies that coin.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath, pathToFileURL } from 'node:url'
import path from 'node:path'
import { SuiGrpcClient } from '@mysten/sui/grpc'
import { Transaction } from '@mysten/sui/transactions'
import { normalizeStructTag } from '@mysten/sui/utils'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = execFileSync('git', ['rev-parse', '--show-toplevel'], {
  cwd: here,
  encoding: 'utf8'
}).trim()
const address =
  process.env.MULTIPLY_E2E_ADDRESS ??
  '0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db'
const out = path.resolve(
  process.env.MULTIPLY_E2E_OUT ?? path.join(repo, 'artifacts/multiply-principal-coin')
)
const entry = process.env.MULTIPLY_E2E_PACKAGE
  ? pathToFileURL(path.resolve(process.env.MULTIPLY_E2E_PACKAGE))
  : new URL('../dist/index.js', import.meta.url)
const sdk = await import(entry.href)
const client = new SuiGrpcClient({
  network: 'mainnet',
  baseUrl: process.env.SUI_GRPC_URL ?? 'https://fullnode.mainnet.sui.io:443'
})

// Same directory the API serves (navi-open-api src/services/multiply/registry.ts).
const SUI = normalizeStructTag('0x2::sui::SUI')
const VSUI = normalizeStructTag(sdk.VSUI)
const HASUI = normalizeStructTag(sdk.HASUI)
const USDC = normalizeStructTag(
  '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'
)
const USDSUI = normalizeStructTag(
  '0x44f838219cf67b058f3b37907b655f226153c18e33dfcd0da559a844fea9b1c1::usdsui::USDSUI'
)
const loop = (id, numericId, version, market, collateral, debt, emodeId) => ({
  id,
  registryKey: { strategyNumericId: numericId, strategyVersion: version },
  market,
  ...(emodeId !== undefined ? { emodeId } : {}),
  principalCoinType: debt,
  collateralCoinType: collateral,
  debtCoinType: debt,
  acceptedInputCoinTypes: [debt, collateral]
})
const strategies = [
  loop('main-vsui-sui', '4', '2', 'main', VSUI, SUI, 0),
  loop('main-hasui-sui', '5', '1', 'main', HASUI, SUI),
  loop('main-usdsui-usdc', '7', '2', 'main', USDSUI, USDC, 2),
  loop('isolated-vsui-sui', '9', '1', 'vsui-sui', VSUI, SUI)
]
const retiredRegistryKeys = [
  ...['1', '2', '3', '4', '7'].map((strategyNumericId) => ({
    strategyNumericId,
    strategyVersion: '1'
  })),
  { strategyNumericId: '6', strategyVersion: '1' }
]
// The API client's options, minus its own caching data source.
const engine = sdk.createMultiplyClient({
  client,
  strategies,
  retiredRegistryKeys,
  capRegistry: sdk.MAINNET_CAP_REGISTRY,
  converters: [],
  fallbackConverter: sdk.astrosConverter({ client }),
  rateHintProvider: sdk.createChainRateHintReader(client)
})
const volo = sdk.voloConverter({ client })
const constraints = { minHealthFactor: '1.05', maxSlippageBps: 50 }
const targets = ['main-vsui-sui', 'isolated-vsui-sui']
const symbol = (type) => (type === SUI ? 'SUI' : type === VSUI ? 'vSUI' : type)
const scenarios = [
  { name: 'add_principal-SUI', action: { type: 'add_principal', amount: '200000000' }, coin: SUI },
  {
    name: 'add_principal-vSUI',
    action: { type: 'add_principal', amount: '200000000', inputCoinType: VSUI },
    coin: VSUI,
    stakeSui: '1100000000'
  },
  {
    name: 'remove_principal-SUI',
    action: { type: 'remove_principal', amount: '100000000' },
    coin: SUI
  },
  {
    name: 'remove_principal-vSUI',
    action: { type: 'remove_principal', amount: '100000000', outputCoinType: VSUI },
    coin: VSUI
  },
  { name: 'close-SUI', action: { type: 'close' }, coin: SUI },
  { name: 'close-vSUI', action: { type: 'close', outputCoinType: VSUI }, coin: VSUI }
]

const json = (value) =>
  JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v), 2) + '\n'
const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const manifest = []
async function save(file, value) {
  const text = json(value)
  await mkdir(path.dirname(path.join(out, file)), { recursive: true })
  await writeFile(path.join(out, file), text)
  manifest.push({ file, sha256: sha256(text) })
}
const sum = (list, type) =>
  list.filter((c) => c.coinType === type).reduce((total, c) => total + BigInt(c.amount), 0n)

async function rejects(promise, code) {
  try {
    await promise
    return { ok: false, got: 'resolved' }
  } catch (error) {
    return { ok: error?.code === code, got: error?.code ?? String(error) }
  }
}

async function runScenario(strategy, scenario) {
  const row = {
    strategy: strategy.id,
    scenario: scenario.name,
    coin: symbol(scenario.coin),
    checks: {}
  }
  const fail = (key, ok, detail) => {
    row.checks[key] = detail === undefined ? ok : { ok, ...detail }
    return ok
  }
  const quote = await engine.quote(address, strategy, scenario.action, constraints)
  const file = `${strategy.id}/${scenario.name}`
  await save(`${file}.quote.json`, quote)
  const echoKey = scenario.action.type === 'add_principal' ? 'inputCoinType' : 'outputCoinType'
  row.echo = quote.action[echoKey]
  fail('echo', quote.action[echoKey] === scenario.coin, { echoed: symbol(quote.action[echoKey]) })
  row.inputs = quote.estimate.inputs.map((c) => `${c.amount} ${symbol(c.coinType)}`)
  row.outputs = quote.estimate.outputs.map((c) => `${c.amount} ${symbol(c.coinType)}`)
  row.minOutputs = quote.estimate.minOutputs.map((c) => `${c.amount} ${symbol(c.coinType)}`)
  row.withdrawAmount = quote.execution.withdrawAmount
  row.conversion = quote.execution.conversions.map(
    (c) =>
      `${c.input.amount} ${symbol(c.input.coinType)} -> ${c.expectedOutput.amount} ${symbol(c.expectedOutput.coinType)}`
  )
  if (scenario.action.type === 'add_principal') {
    fail(
      'inputs',
      quote.estimate.inputs.length === 1 &&
        quote.estimate.inputs[0].coinType === scenario.coin &&
        quote.estimate.inputs[0].amount === scenario.action.amount
    )
    fail(
      'funding',
      quote.execution.funding.kind === (scenario.coin === VSUI ? 'collateral' : 'debt')
    )
  } else {
    // The chosen coin is the guaranteed payout; the other pair asset may appear only as a remainder.
    fail(
      'minOutputs',
      quote.estimate.minOutputs.length > 0 &&
        quote.estimate.minOutputs.every((c) => c.coinType === scenario.coin)
    )
    fail(
      'outputs',
      quote.estimate.outputs.some((c) => c.coinType === scenario.coin) &&
        quote.estimate.outputs.every((c) => c.coinType === SUI || c.coinType === VSUI)
    )
    if (scenario.action.type === 'remove_principal')
      fail(
        'minPayout>=amount',
        sum(quote.estimate.minOutputs, scenario.coin) >= BigInt(scenario.action.amount)
      )
  }

  const tx = new Transaction()
  tx.setSender(address)
  tx.setGasBudget(1_000_000_000)
  let coins = []
  if (scenario.action.type === 'add_principal') {
    if (scenario.coin === SUI)
      coins = [{ coinType: SUI, coin: tx.splitCoins(tx.gas, [scenario.action.amount])[0] }]
    else {
      const stake = await volo.quote({
        coinIn: SUI,
        coinOut: VSUI,
        amountIn: scenario.stakeSui,
        slippageBps: 0
      })
      assert(
        BigInt(stake.minOutput.amount) >= BigInt(scenario.action.amount),
        'Volo stake too small'
      )
      const staked = await volo.buildPTB(tx, stake, tx.splitCoins(tx.gas, [scenario.stakeSui])[0], {
        changeRecipient: address
      })
      if (staked.change.length)
        tx.transferObjects(
          staked.change.map((c) => c.coin),
          address
        )
      coins = [{ coinType: VSUI, coin: staked.coinOut }]
      row.funding = `staked ${scenario.stakeSui} SUI via Volo in-PTB -> >= ${stake.minOutput.amount} vSUI`
    }
  }
  const built = await engine.buildPTB(tx, quote, { coins })
  assert(!built.createdAccountCap, 'An existing position must not create a Cap')
  if (built.coins.length)
    tx.transferObjects(
      built.coins.map((c) => c.coin),
      address
    )
  const bytes = await tx.build({ client })
  const simulation = await client.core.simulateTransaction({
    transaction: bytes,
    checksEnabled: true,
    include: { effects: true, balanceChanges: true, events: true }
  })
  const result = simulation.Transaction ?? simulation.FailedTransaction
  const gas = result.effects?.gasUsed
  const netGas = gas
    ? BigInt(gas.computationCost) + BigInt(gas.storageCost) - BigInt(gas.storageRebate)
    : 0n
  const delta = (type) =>
    (result.balanceChanges ?? [])
      .filter((b) => b.address === address && normalizeStructTag(b.coinType) === type)
      .reduce((total, b) => total + BigInt(b.amount), 0n)
  // Wallet receipt per coin, gas added back for SUI (any Pyth update fee still counts against it).
  const received = { [SUI]: delta(SUI) + netGas, [VSUI]: delta(VSUI) }
  row.simulation = result.status.success
    ? 'success'
    : JSON.stringify(result.status.error ?? result.status)
  row.gas = String(netGas)
  row.walletDelta = { SUI: String(delta(SUI)), vSUI: String(delta(VSUI)) }
  row.received = { SUI: String(received[SUI]), vSUI: String(received[VSUI]) }
  await save(`${file}.simulation.json`, {
    digest: result.digest,
    status: result.status,
    gasUsed: gas,
    balanceChanges: result.balanceChanges,
    events: (result.events ?? []).map((e) => e.eventType),
    transactionBase64: Buffer.from(bytes).toString('base64'),
    commands: tx.getData().commands.length
  })
  fail('simulation', result.status.success === true)
  if (scenario.action.type !== 'add_principal')
    for (const type of [SUI, VSUI]) {
      const minimum = sum(quote.estimate.minOutputs, type)
      if (minimum > 0n)
        fail(`received>=min ${symbol(type)}`, received[type] >= minimum, {
          received: String(received[type]),
          min: String(minimum)
        })
    }
  row.pass = Object.values(row.checks).every((v) => v === true || v?.ok === true)
  return row
}

const report = {
  signed: false,
  broadcast: false,
  startedAt: new Date().toISOString(),
  sdk: JSON.parse(await readFile(path.join(here, '../package.json'), 'utf8')).version,
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
  workingTreeClean:
    execFileSync('git', ['status', '--porcelain', '--', 'packages/multiply/src'], {
      cwd: repo,
      encoding: 'utf8'
    }).trim() === '',
  address,
  constraints,
  rows: [],
  negative: []
}
await rm(out, { recursive: true, force: true })
await mkdir(out, { recursive: true })
try {
  const positions = await engine.getPosition(address)
  await save('positions.json', positions)
  report.positions = positions.map((p) => ({
    strategy: p.strategy.id,
    collateral: p.collateralAmount,
    debt: p.debtAmount,
    healthFactor: p.healthFactor,
    leverage: p.leverage
  }))
  for (const id of targets) {
    const strategy = strategies.find((s) => s.id === id)
    assert(
      positions.some((p) => p.strategy.id === id && BigInt(p.collateralAmount) > 0n),
      `No active ${id} position`
    )
    for (const scenario of scenarios) {
      let row
      try {
        row = await runScenario(strategy, scenario)
      } catch (error) {
        row = {
          strategy: id,
          scenario: scenario.name,
          pass: false,
          error: `${error?.code ?? ''} ${error?.message ?? error}`
        }
      }
      report.rows.push(row)
      console.log(
        `${row.pass ? 'PASS' : 'FAIL'} ${id} ${scenario.name}${row.error ? ` ${row.error}` : ''}`
      )
    }
    // Rejections and echo semantics: quote only, nothing is built.
    const negative = async (name, promise, code) => {
      const r = await rejects(promise, code)
      report.negative.push({ strategy: id, name, expected: code, got: r.got, pass: r.ok })
    }
    await negative(
      'remove_principal outputCoinType=USDC',
      engine.quote(
        address,
        strategy,
        { type: 'remove_principal', amount: '100000000', outputCoinType: USDC },
        constraints
      ),
      'UNSUPPORTED_OUTPUT_COIN'
    )
    await negative(
      'close outputCoinType=USDC',
      engine.quote(address, strategy, { type: 'close', outputCoinType: USDC }, constraints),
      'UNSUPPORTED_OUTPUT_COIN'
    )
    await negative(
      'add_principal inputCoinType=USDC',
      engine.quote(
        address,
        strategy,
        { type: 'add_principal', amount: '100000000', inputCoinType: USDC },
        constraints
      ),
      'UNSUPPORTED_INPUT_COIN'
    )
    const short = await engine.quote(
      address,
      strategy,
      { type: 'close', outputCoinType: '0x2::sui::SUI' },
      constraints
    )
    report.negative.push({
      strategy: id,
      name: 'close outputCoinType=0x2::sui::SUI echoes the normalized type',
      expected: SUI,
      got: short.action.outputCoinType,
      pass: short.action.outputCoinType === SUI
    })
    const tampered = structuredClone(short)
    tampered.action.outputCoinType = VSUI
    await negative(
      'buildPTB after changing a quoted outputCoinType',
      engine.buildPTB(new Transaction(), tampered, { coins: [] }),
      'INVALID_QUOTE'
    )
  }
  // A vSUI close only sells what repays the debt; a SUI close sells all collateral.
  report.closeSwapSize = targets.map((id) => {
    const of = (name) => report.rows.find((r) => r.strategy === id && r.scenario === name)
    return {
      strategy: id,
      'close-SUI': of('close-SUI')?.conversion,
      'close-vSUI': of('close-vSUI')?.conversion
    }
  })
  report.success = report.rows.every((r) => r.pass) && report.negative.every((r) => r.pass)
} catch (error) {
  report.success = false
  report.error = error?.stack ?? String(error)
}
report.finishedAt = new Date().toISOString()
await save('report.json', report)

const md = [
  '# Multiply principal coin choice: mainnet simulation',
  '',
  `- SDK \`@naviprotocol/multiply@${report.sdk}\`, commit \`${report.commit}\`${report.workingTreeClean ? '' : ' (uncommitted src changes)'}`,
  `- Wallet \`${address}\`, constraints \`${JSON.stringify(constraints)}\``,
  `- ${report.startedAt} to ${report.finishedAt}. Unsigned \`simulateTransaction\` only: nothing signed or broadcast.`,
  `- Result: **${report.success ? 'PASS' : 'FAIL'}** (${report.rows.filter((r) => r.pass).length}/${report.rows.length} scenarios, ${report.negative.filter((r) => r.pass).length}/${report.negative.length} rejection/echo checks)`,
  ...(report.error ? ['', '```', report.error, '```'] : []),
  '',
  '## Positions before',
  '',
  '| Strategy | Collateral | Debt | HF | Leverage |',
  '| --- | --- | --- | --- | --- |',
  ...(report.positions ?? []).map(
    (p) => `| ${p.strategy} | ${p.collateral} | ${p.debt} | ${p.healthFactor} | ${p.leverage} |`
  ),
  '',
  '## Scenarios (quote + buildPTB + simulation)',
  '',
  '| Strategy | Scenario | Echo | Inputs | Swap | Outputs | minOutputs | Received (gas added back) | Simulation | Pass |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...report.rows.map((r) =>
    r.error
      ? `| ${r.strategy} | ${r.scenario} | | | | | | | ${r.error} | FAIL |`
      : `| ${r.strategy} | ${r.scenario} | ${symbol(r.echo)} | ${r.inputs.join('<br>') || '-'} | ${r.conversion.join('<br>') || '-'} | ${r.outputs.join('<br>') || '-'} | ${r.minOutputs.join('<br>') || '-'} | ${r.received.SUI} SUI<br>${r.received.vSUI} vSUI | ${r.simulation} | ${r.pass ? 'PASS' : 'FAIL'} |`
  ),
  '',
  'The vSUI add_principal stakes 1.1 SUI through Volo earlier in the same PTB, because the wallet holds no vSUI. Its SUI and vSUI receipts are therefore not payouts.',
  '',
  '## Rejection and echo checks (quote only)',
  '',
  '| Strategy | Check | Expected | Got | Pass |',
  '| --- | --- | --- | --- | --- |',
  ...report.negative.map(
    (r) =>
      `| ${r.strategy} | ${r.name} | ${symbol(r.expected)} | ${symbol(r.got)} | ${r.pass ? 'PASS' : 'FAIL'} |`
  ),
  '',
  'Per-scenario quotes and simulation summaries are under `<strategy>/`. `manifest.json` lists every file with its SHA-256.',
  ''
].join('\n')
await writeFile(path.join(out, 'report.md'), md)
manifest.push({ file: 'report.md', sha256: sha256(md) })
await writeFile(path.join(out, 'manifest.json'), json(manifest))
console.log(`${report.success ? 'PASS' : 'FAIL'} -> ${out}`)
if (!report.success) process.exitCode = 1
