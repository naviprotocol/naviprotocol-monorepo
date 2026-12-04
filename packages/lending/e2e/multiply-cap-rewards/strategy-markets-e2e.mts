// E2E: Multiply strategy markets come from open-api's /navi/multiply/config, so a strategy added
// after an SDK release maps to its market without a new SDK. Read-only against mainnet.
//
//   npx tsx e2e/multiply-cap-rewards/strategy-markets-e2e.mts <open-api base> <wallet> <out.json>
//
// <open-api base> is an open-api that serves /navi/multiply/config, e.g. a local `next dev` of
// open-api main (http://127.0.0.1:3187/api). <wallet> holds a Cap of a strategy that is not in the
// SDK's built-in MULTIPLY_STRATEGY_MARKETS (strategy 9, isolated vSUI/SUI, on 2026-12-04).
//
// 1. config:     the SDK reads the real config; strategy 9 maps to its market; one request (cached),
//                no query string.
// 2. down:       open-api unreachable → built-in table, a warning, no throw; strategy 9 has no market.
// 3. prod:       the production open-api as it is today.
// 4. rewards:    the wallet's rewards with the config (Cap 9 queried in one market) equal those with
//                the config unreachable (Cap 9 queried in every market). Pools and markets come
//                from the production open-api; only the config request is redirected.
// 5. bad config: the real config served with strategy 9 under a market the SDK does not know and
//                strategy 5 listed under two markets → both have no market (every market queried).
import { createServer } from 'node:http'
import { writeFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import {
  getMultiplyStrategyMarkets,
  getUserAvailableLendingRewards,
  getUserMultiplyCaps,
  MARKETS,
  MULTIPLY_STRATEGY_MARKETS
} from '../../src/index'

const [BASE, WALLET, OUT] = process.argv.slice(2)
const NEW_ID = 9
const markets = Object.values(MARKETS) as any[]
const report: Record<string, any> = { openApi: BASE, wallet: WALLET, at: new Date().toISOString() }
const fail = (msg: string) => {
  console.error('FAIL', msg)
  process.exitCode = 1
}
const services = (baseUrl: string) => ({ services: { naviOpenApi: { baseUrl } } })

// Record every config request the SDK makes. In step 4 everything else (pools, markets) comes from
// the production open-api and only the config request is sent to <open-api base> or fails.
const configRequests: string[] = []
let configRoute: 'as-is' | 'base' | 'down' = 'as-is'
const realFetch = globalThis.fetch
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input)
  if (!url.includes('/navi/multiply/config')) return realFetch(input, init)
  configRequests.push(url)
  if (configRoute === 'down') throw new TypeError('fetch failed (open-api down)')
  return realFetch(configRoute === 'base' ? `${BASE}/navi/multiply/config` : input, init)
}) as typeof fetch
const warnings: string[] = []
const realWarn = console.warn
console.warn = (...args: any[]) => {
  warnings.push(args.map(String).join(' ').slice(0, 200))
}

// 1. config
const config = await (await realFetch(`${BASE}/navi/multiply/config`)).json()
const fromConfig = await getMultiplyStrategyMarkets(services(BASE))
await getMultiplyStrategyMarkets(services(BASE))
report.config = {
  configVersion: config.data.configVersion,
  strategies: config.data.strategies.map((s: any) => ({
    id: s.strategyId,
    market: s.market,
    registryKey: s.registryKey
  })),
  sdkMarkets: fromConfig,
  requests: [...configRequests]
}
if (NEW_ID in MULTIPLY_STRATEGY_MARKETS)
  fail(`strategy ${NEW_ID} is already built in; pick a newer one`)
if (fromConfig[NEW_ID] !== 'vsui-sui') fail(`strategy ${NEW_ID} → ${fromConfig[NEW_ID]}`)
for (const [id, market] of Object.entries(MULTIPLY_STRATEGY_MARKETS))
  if (fromConfig[Number(id)] !== market)
    fail(`built-in strategy ${id} changed to ${fromConfig[Number(id)]}`)
if (configRequests.length !== 1 || configRequests[0].includes('?'))
  fail(`config requests: ${JSON.stringify(configRequests)}`)

// 2. down
const down = await getMultiplyStrategyMarkets({
  ...services('http://127.0.0.1:9/api'),
  disableCache: true
})
report.down = { sdkMarkets: down, warnings: [...warnings] }
if (down !== MULTIPLY_STRATEGY_MARKETS || NEW_ID in down)
  fail('open-api down did not fall back to the built-in table')
if (!warnings.length) fail('open-api down logged no warning')

// 3. prod
warnings.length = 0
const prodStatus = (await realFetch('https://open-api.naviprotocol.io/api/navi/multiply/config'))
  .status
const prod = await getMultiplyStrategyMarkets({ disableCache: true })
report.prod = { status: prodStatus, sdkMarkets: prod, warnings: [...warnings] }
if (prodStatus === 200 ? prod[NEW_ID] !== 'vsui-sui' : prod !== MULTIPLY_STRATEGY_MARKETS)
  fail(`production open-api (${prodStatus}) gave ${JSON.stringify(prod)}`)

// 4. rewards
const fresh = { disableCache: true } as any
configRoute = 'base'
const capsConfig = await getUserMultiplyCaps(WALLET, fresh)
const rewardsConfig = await getUserAvailableLendingRewards(WALLET, { markets, ...fresh })
configRoute = 'down'
const capsDown = await getUserMultiplyCaps(WALLET, fresh)
const rewardsDown = await getUserAvailableLendingRewards(WALLET, { markets, ...fresh })
configRoute = 'as-is'
const newCaps = capsConfig.filter((cap) => cap.strategyNumericId === NEW_ID)
if (!newCaps.length) fail(`${WALLET} holds no strategy ${NEW_ID} Cap`)
const queried = (caps: typeof capsConfig) =>
  Object.fromEntries(caps.map((cap) => [cap.accountCap, cap.market ? 1 : markets.length]))
const rewardKey = (r: any) =>
  [r.accountCap ?? r.address, r.market, r.assetCoinType, r.rewardCoinType, r.option].join('|')
const keysConfig = rewardsConfig.map(rewardKey).sort()
const keysDown = rewardsDown.map(rewardKey).sort()
const newCapIds = new Set(newCaps.map((cap) => cap.accountCap))
report.rewards = {
  caps: capsConfig.map((cap) => ({
    ...cap,
    marketWhenDown: capsDown.find((c) => c.accountCap === cap.accountCap)?.market ?? null
  })),
  marketsQueriedPerCap: { config: queried(capsConfig), down: queried(capsDown) },
  rows: { config: keysConfig.length, down: keysDown.length },
  newCapRowsWhenDown: rewardsDown.filter((r) => newCapIds.has(r.accountCap!)).map(rewardKey),
  sameRows: JSON.stringify(keysConfig) === JSON.stringify(keysDown)
}
for (const cap of newCaps) {
  if (cap.market !== 'vsui-sui') fail(`Cap ${cap.accountCap} market ${cap.market}`)
  if (capsDown.find((c) => c.accountCap === cap.accountCap)?.market !== undefined)
    fail('Cap 9 has a market with open-api down')
}
// Queried in every market, Cap 9's rewards are only in its strategy's market.
for (const r of rewardsDown)
  if (newCapIds.has(r.accountCap!) && r.market !== 'vsui-sui') fail(`Cap 9 reward in ${r.market}`)
if (!report.rewards.sameRows) fail('rewards differ between config and fallback')

// 5. bad config
const bad = structuredClone(config)
const isolated = bad.data.strategies.find(
  (s: any) => s.registryKey.strategyNumericId === String(NEW_ID)
)
isolated.market = 'no-such-market'
const hasui = bad.data.strategies.find((s: any) => s.registryKey.strategyNumericId === '5')
bad.data.strategies.push({
  ...hasui,
  strategyId: 'hasui-elsewhere',
  market: 'vsui-sui',
  registryKey: { strategyNumericId: '5', strategyVersion: '2' }
})
const server = createServer((req, res) => {
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(req.url === '/api/navi/multiply/config' ? bad : {}))
})
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
const badBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`
const fromBad = await getMultiplyStrategyMarkets(services(badBase))
server.close()
report.badConfig = {
  served: bad.data.strategies.map((s: any) => ({ market: s.market, registryKey: s.registryKey })),
  sdkMarkets: fromBad
}
if (fromBad[NEW_ID] !== undefined || !(NEW_ID in fromBad))
  fail(`unknown market gave ${fromBad[NEW_ID]}`)
if (fromBad[5] !== undefined) fail(`strategy 5 in two markets gave ${fromBad[5]}`)
if (fromBad[4] !== 'main' || fromBad[1] !== 'vsui-sui') fail('bad config changed other strategies')

console.warn = realWarn
writeFileSync(OUT, JSON.stringify(report, null, 2))
console.log(
  `config: 9→${fromConfig[NEW_ID]} (${report.config.requests.length} request) | down: 9→${down[NEW_ID]} | prod: HTTP ${prodStatus}`
)
console.log(
  `rewards: ${keysConfig.length} rows with config, ${keysDown.length} with fallback, same=${report.rewards.sameRows}; Cap 9 markets queried: ${[...newCapIds].map((id) => `${report.rewards.marketsQueriedPerCap.config[id]} vs ${report.rewards.marketsQueriedPerCap.down[id]}`).join(', ')}`
)
console.log(`bad config: 9→${fromBad[NEW_ID]}, 5→${fromBad[5]}`)
console.log(process.exitCode ? 'FAILED' : 'PASS')
