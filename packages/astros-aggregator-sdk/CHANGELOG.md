# @naviprotocol/astros-aggregator-sdk

## 2.0.13

### Patch Changes

- Raise the minimum `@mysten/sui` from 2.0.0 to 2.16.0. Versions before 2.15 were accepted but failed at import, because they lack an export this package uses. Post-quantum (ML-DSA-65) accounts need `@mysten/sui` 2.36.0 or later.

## 2.0.12

### Patch Changes

- Contract addresses delivered with the route: when the `find_routes` response carries
  `contracts: { v: 1, items: { <dex>: { package, api } } }`, the swap for that DEX calls the
  delivered package instead of the built-in one, so an address-only protocol upgrade no longer
  needs an SDK release. A delivered package is used only if the DEX is overridable, the address
  is well formed, `api` matches the interface this SDK builds, and its on-chain original id is one
  of the DEX's official lineages (only the holder of that UpgradeCap can publish into it). Any
  other case, a failed lookup or a lookup slower than 5 s falls back to the built-in address.
- The override is scoped to one transaction build; concurrent builds keep their own targets and
  `AggregatorConfig` is never mutated.
- Older SDKs ignore `contracts`.
- Aftermath swaps call amm v6 (`0xe52057ba…`) `swap::swap_exact_in` instead of v5. Since
  2026-12-02 the Aftermath PoolRegistry is at protocol version 5 and v5 (accepts at most 4)
  aborts with code 63 in `pool_registry::assert_correct_package`, so 2.0.10 / 2.0.11 can no longer
  swap through Aftermath. v6 keeps the same `swap_exact_in` signature and swap path (same original
  id `0xefe170ec…`, so the route contracts also accept a delivered v6).
- Bump the `find_routes` client version from 21 to 22: the backend returns Aftermath routes only
  to version 22 and above.
- SpringSui swaps (`Dex.SPRINGSUI`, Suilend LSTs such as sSUI, xSUI, lofiSUI): `liquid_staking::mint`
  (SUI -> LST) and `liquid_staking::redeem` (LST -> SUI) on package v10 (`0x47c4b62a…`). Each LST has
  its own `LiquidStakingInfo<LST>`, so the object comes from the hop id and the type argument from the
  hop's non-SUI coin. Route contracts accept a delivered package of lineage `0xb0575765…`.
- Bump the `find_routes` client version to 23: the backend returns SpringSui routes only to version
  23 and above.

## 2.0.11

### Patch Changes

- Cetus swaps call integrate v18 (`0x664e9418…`, links CLMM v16 and move-stl v6) instead of v17.
  Cetus raises the CLMM GlobalConfig package version from 15 to 16 before 2026-12-11; from then on
  v17 (CLMM v15) aborts with code 10. v18 takes the same `router::swap` arguments and returns the
  same amounts as v17 while the GlobalConfig is still at 15.
- Cetus DLMM calls package v11 (`0xd556a257…`). The `Versioned` object moved to 11 on 2026-11-27,
  so v10 (2.0.10 and `2.0.10-preview.20261125.bcf5b22`) aborts. The backend returns cetusDlmm
  routes only to `find_routes` version 21 and above.
- Bump the `find_routes` client version from 20 to 21 for backend capability gating.
- 2.0.10 was never published as a release (only `2.0.10-preview.20261125.bcf5b22`); 2.0.11 is the
  first release with the 2.0.10 changes below.

## 2.0.10

### Patch Changes

- Aftermath swaps call amm v5 (`0x93056cd8…`) `swap::swap_exact_in` instead of v2. Since
  2026-11-13 the Aftermath PoolRegistry is at protocol version 4; v2 requires exactly 2 and
  aborts with code 40, v4 accepts at most 3. The v5 entry keeps the same arguments. Bump the
  `find_routes` client version from 18 to 20 for backend capability gating.
- New swap sources, gated on the backend at `find_routes` version 19 (this release sends 20, so
  it receives them): Cetus DLMM (`Dex.CETUS_DLMM`), alphafi stSUI, haWAL, afSUI and FlowX AMM v2
  (`Dex.FLOWX_AMM`). Cetus DLMM calls package v10, which must match the on-chain `Versioned`
  object; if Cetus bumps it, the backend stops returning cetusDlmm routes until the SDK and the
  backend are both updated.
- `buildSwapWithoutServiceFee` now throws `Unsupported provider: <name>` for a route hop it cannot
  build, instead of skipping the hop and failing later in `mergeCoins` with a type mismatch.

## 2.0.9

### Patch Changes

- DeepBook swaps no longer go through NAVI's `sponsored_deep` (its DEEP pool was drained
  and is retired). `makeDeepbookPTB` now calls DeepBook v9 `pool::swap_exact_base_for_quote`
  / `swap_exact_quote_for_base` directly with a zero DEEP coin, so the taker fee is paid
  from the input coin (taker fee x 1.25). The returned DEEP coin (always zero) is sent to
  the user with `transfer_nonzero`. Bump the `find_routes` client version from 17 to 18
  for backend capability gating.

## 2.0.8

### Patch Changes

- Add a read-only DeepBook v9 call (`pool::pool_book_params`) before the
  `sponsored_deep` swap. `sponsored_deep` links DeepBook v1, which now aborts in
  `pool::load_inner` with code 12; the extra call upgrades the PTB's DeepBook linkage
  to v9 so sponsored DeepBook swaps execute again. Bump the `find_routes` client
  version from 16 to 17 for backend capability gating.

## 2.0.7

### Patch Changes

- Update the Cetus integrate package to on-chain v17 (`0x9ee0534b…`, links CLMM v15)
  so `router::swap` no longer aborts in `config::checked_package_version` after Cetus
  raised GlobalConfig `package_version` to 15, and bump the `find_routes` client
  version from 15 to 16 for backend capability gating.

## 2.0.6

### Patch Changes

- Update the Cetus integrate package to on-chain v16 (`0xae9c208c…`) so
  `router::swap` no longer aborts in `config::checked_package_version`, and bump
  the `find_routes` client version from 14 to 15 for backend capability gating.

## 2.0.5

### Patch Changes

- Fix NodeNext-compatible ESM output and package entry points.

## 2.0.4

### Patch Changes

- fix address-balance coin selection

## 2.0.1

### Patch Changes

- 455b1ce: fix(astros-sdk): bump Kriya V3 package to on-chain v4

  Kriya upgraded its published package to v4; the stale v2 id makes
  `trade::flash_swap` abort 69 (`assert_supported_version`) on mainnet
  swaps routed through Kriya V3. Point `kriyaV3PackageId` at the current
  on-chain v4 (`0x0d7305a7…`). `kriyaV3Version` (shared version registry
  object) is unchanged.

## 2.0.0-beta.1

### Patch Changes

- Prepare the Sui SDK v2 beta release with Core API gRPC dry-run/execute
  adapters and normalized transaction result handling for swap PTBs.

## 1.14.3

### Patch Changes

- a9a62cb: fix(aggregator-sdk): bump find_routes version 13 -> 14 for magma v4 gating

  Pairs with the magma v4 integrate package fix. The router API gates magma routes behind a
  minimum client version; bumping the request version to 14 lets the backend return magma only
  to clients running this (fixed) SDK, while older clients keep getting magma-free routes.

- 336b7cc: fix(aggregator-sdk): update magma integrate package to on-chain v4

  Magma upgraded its on-chain GlobalConfig.package_version to 4 and enforces it via
  config::checked_package_version. The previous integrate package (0x4a9d6fb6, synced from
  @magmaprotocol/magma-ts-sdk@1.1.1) is pre-v4, so router::swap aborted with code 10 on real
  swaps (preswap was unaffected, masking the issue). Point magmaIntegratePublishedAt at the
  current v4 integrate package 0x668909f9. Verified via devInspect: SUI->USDC and USDC->SUI
  both succeed.

## 1.14.2

### Patch Changes

- 06e4b66: Sync magma config to @magmaprotocol/magma-ts-sdk@1.1.1.

  Magma protocol shipped a new integrate package on 2025-12-04
  (`0x4a9d6fb6f34ca8918756c2dfddf8f0a7fd5ef590bcffa6c03db24a6f10f42c5e`)
  to bypass a deprecated `pool::split_fees` path in the legacy integrate
  `0x7c369062...` that aborts in the b2a swap direction (e.g. SUI→USDC
  fails while USDC→SUI succeeds on the same pool).

  This patch updates the hardcoded magma addresses in `AggregatorConfig`
  to match `@magmaprotocol/magma-ts-sdk@1.1.1` `sdkOptions`, so PTBs
  built by `makeMAGMAPTB` / `makeMAGMAALMMPTB` target the new contracts:

  - `magmaPublishedAt`: `0x4a35d3...` → `0x183af2adf115...` (CLMM clmm_pool.published_at)
  - `magmaIntegratePublishedAt`: `0x7c369062...` → `0x4a9d6fb6f34c...` (integrate.published_at — split_fees fix)
  - `magmaAlmmPackageId`: `0x17ec44d2...` → `0x532bf64e6f0b...` (almm_pool.package_id)
  - `magmaAlmmPublishedAt`: `0xa8b3dbe6...` → `0x8800c3f7496a...` (almm_pool.published_at)
  - `magmaAlmmFactory`: `0x29999aad...` → `0xedb456e93e42...` (almmConfig.factory)

  `magmaPackageId` and `magmaConfigId` remain unchanged (type stub and
  global config object are stable).

## 1.14.1

### Patch Changes

- 895543c: update turbos package

## 1.14.0

### Minor Changes

- Improve gas usage

## 1.13.1

### Patch Changes

- Fix user agent of the get slippage setting api call

## 1.13.0

### Minor Changes

- Update bluefin package id

## 1.12.0

### Minor Changes

- Fix Magma ALMM and add high price impact warning

## 1.11.0

### Minor Changes

- Update FlowX

## 1.10.0

### Minor Changes

- Improve setting option for slippage

## 1.9.1

### Patch Changes

- Update the version for getting quote

## 1.9.0

### Minor Changes

- Magma ALMM dex

## 1.8.0

### Minor Changes

- Adjust type for error report and update Haedal package id
- Move @mysten/sui to peer dependency

## 1.7.1

### Patch Changes

- Fix cetus and magma dex's

## 1.7.0

### Minor Changes

- FlowX dex

## 1.6.0

### Minor Changes

- Update denpendency version

## 1.5.0

### Minor Changes

- Positive slippage update

## 1.4.3

### Patch Changes

- Fix the amount value calculation

## 1.4.2

### Patch Changes

- Fix swap option usage

## 1.4.0

### Minor Changes

- Upgrade slippage check version

## 1.3.0

### Minor Changes

- Introduce positive slippage v3

## 1.2.0

### Minor Changes

- Revert feature

## 1.1.0

### Minor Changes

- eaf8462: Integrate FlowX sdk
