# @naviprotocol/lending

## 2.2.3

### Patch Changes

- Raise the minimum `@mysten/sui` from 2.0.0 to 2.16.0. Versions before 2.15 were accepted but failed at import, because they lack an export this package uses. Post-quantum (ML-DSA-65) accounts need `@mysten/sui` 2.36.0 or later.

## 2.2.2

### Patch Changes

- 086369f: Return and claim rewards on Multiply positions. A Multiply position lends through its own `AccountCap`, registered in the Multiply Registry, so its rewards accrue to the Cap's address and `getUserAvailableLendingRewards(wallet)` never returned them.

  - New `getUserMultiplyCaps(address)` reads the wallet's Caps from the Multiply Registry (`MULTIPLY_CAP_REGISTRY`, mainnet prod only; empty for other envs), each with its lending account (`accountOwner`), strategy id, version and market. Retired strategies are included, since their Caps can still hold rewards. The Registry is not updated when a Cap is transferred, so each Cap is read from chain and one that is gone, not an `AccountCap`, or no longer held by the wallet is left out. A Cap registered under several strategies is returned once.
  - New `getMultiplyStrategyMarkets()` maps a strategy id to the one market its Caps lend in, read from open-api's `/navi/multiply/config` (cached for 5 minutes, 5 s timeout, honours the `services` option). A strategy added to open-api therefore needs no SDK release. It falls back to the built-in `MULTIPLY_STRATEGY_MARKETS` (1 `vsui-sui`, 2 `hasui-sui`, 3–7 `main`, retired strategies included) and logs a warning when open-api cannot be read; it never throws. A strategy id open-api lists under two markets, or under a market the SDK cannot resolve, has no market.
  - `getUserAvailableLendingRewards` also queries each Multiply Cap, in its strategy's market only. A Cap whose strategy has no known market is queried in every requested market, so its rewards are not missed. A Registry read failure throws, the same as an E-Mode Cap read failure. The E-Mode and Multiply Cap lists are cached for 5 minutes in this query; before, the E-Mode list was cached for the life of the process, so a Cap created after the first query never showed up.
  - `LendingReward` gains `accountCap`, set for rewards on an E-Mode or Multiply Cap. `claimLendingRewardsPTB` claims those with `claim_reward_with_account_cap` on that Cap and pays `owner` (the wallet). With `customCoinReceive`, a reward's own Cap now takes precedence over `options.accountCap`, which before could claim an E-Mode reward with the wrong Cap. Without `customCoinReceive`, passing `options.accountCap` still throws `customCoinReceive is required when accountCap is provided`, as before. Rewards built without `accountCap` but with `emodeId` are claimed as before.

## 2.2.1

### Patch Changes

- 4089b35: Composite ratio price feeds: `OraclePriceFeed` gains an optional `ratioOracleId`, and `isRatioPriceFeed` is exported. A composite asset (e.g. vSUI priced at SUI/USD × `Crypto.VSUI/SUI.RR` after `oracle::set_composite`) lists its ratio feed under the asset's own oracle id, so `filterPriceFeeds` keeps it with the asset's own feed and `updateOraclePricesPTB` pushes both. Behaviour is unchanged for configs without ratio feeds; open-api serves them for `env: 'dev'` (stage_v2) from 2026-11-12.

## 2.2.0

### Minor Changes

- b311c44: Register the hBTC isolated market (`hbtc-usdc`, market id 12) in `MARKETS`. hBTC (Hashi, Sui's native-BTC bridge) is the supply-only collateral asset and native USDC the debt asset. Deployed on stage_v2 (`env: 'dev'`) 2026-10-26; without this entry `getMarketConfig`/`getMarket` throw `Market not found` for id 12 even though the open-api serves its config.
- b311c44: Load the market list from open-api instead of relying only on the built-in `MARKETS`.

  - New `loadMarketConfigs({ env })` fetches `/navi/markets` and stores the list per env; it never throws and falls back to the built-in list on failure.
  - New `getMarketConfigs({ env })` (sync) and `registerMarketConfigs(configs, { env, authoritative })`.
  - `getMarketConfig` now also resolves markets from loaded/registered lists, so a market added to open-api works without an SDK release. Known markets keep their built-in id and name. An optional `{ env }` limits the lookup to that env's list; SDK functions pass their `env`, so two envs that reuse an id for different markets do not mix.
  - `getLendingState` and `getLendingPositions` enumerate the env's loaded list when `markets` is not passed; the reward batch and claim helpers look up pools across that list. `getUserAvailableLendingRewards` still defaults to the main market.
  - The `/navi/markets` request is bounded (5s); a stall falls back to the current list.

## 2.1.0

### Minor Changes

- 96dbd7c: Register the Ember Earn isolated market (`eearn-usdc`, market id 11) in `MARKETS`. eEARN (Ember Earn vault share) is the supply-only collateral asset and native USDC the debt asset. Deployed on stage_v2 (`env: 'dev'`) 2026-10-19; without this entry `getMarketConfig`/`getMarket` throw `Market not found` for id 11 even though the open-api serves its config.

## 2.0.10

### Patch Changes

- e66e711: Register the HIGH / USDC isolated market (`high-usdc`, market id 10) in `MARKETS`. HIGH (Ember High Income) is the supply-only collateral asset and native USDC the debt asset. Deployed on stage_v2 (`env: 'dev'`) 2026-08-26; without this entry `getMarketConfig`/`getMarket` throw `Market not found` for id 10 even though the open-api serves its config.
- 080192d: Rename the `ember` market's display name from `Ember Market` to `eACRED / USDC Market` (key and id unchanged), matching the pair-market naming style.

## 2.0.9

### Patch Changes

- new lending market: sui-eco, sui-usdc, wbtc-usdc, xbtc-usdc, vsui-usdc, vsui-sui, hasui-sui

## 2.0.8

### Patch Changes

- support sender-funded Pyth fees

## 2.0.7

### Patch Changes

- Fix NodeNext-compatible ESM output and package entry points.

## 2.0.6

### Patch Changes

- cbbdcf6: Fix Pyth price feed updates on the v2 Core (gRPC) client: price table entries are plain dynamic fields, so they are now fetched via `getDynamicField` instead of `getDynamicObjectField`, whose `Wrapper<PriceIdentifier>` derivation resolved to a nonexistent object and aborted every price refresh ("failed to update pyth price feeds, msg: Object 0x...").

## 2.0.5

### Patch Changes

- fix address-balance coin selection

## 2.0.4

### Patch Changes

- 2ae3e35: Fix Pyth price feed updates on the v2 Core (gRPC) client: price table entries are plain dynamic fields, so they are now fetched via `getDynamicField` instead of `getDynamicObjectField`, whose `Wrapper<PriceIdentifier>` derivation resolved to a nonexistent object and aborted every price refresh ("failed to update pyth price feeds, msg: Object 0x...").

## 2.0.0-beta.1

### Patch Changes

- Prepare the Sui SDK v2 beta release with Core API gRPC read/simulate support,
  explicit GraphQL capability wiring, Address Balances normalization, and
  service endpoint configuration for NAVI/Open API callers.

## 1.4.0

### Minor Changes

- Add EMode support with enhanced data structures and reward handling
- Upgrade oracle price update to v2 with switchboard aggregator
- Support multi-market queries and refactor data structures
- Improve lending rewards calculation with correct pool matching

### Patch Changes

- Fix lending position id and market issues
- Add new balance field to the Pool type
- Enhance documentation for oracle and account modules

## 1.3.2

### Patch Changes

- c0484fb: Add support for deprecating token pools.

## 1.2.0

### Minor Changes

- Move @mysten/sui to peer dependency

## 1.1.0

### Minor Changes

- Update sui package version
