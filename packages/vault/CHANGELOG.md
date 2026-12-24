# @naviprotocol/vault

## 0.3.0

### Minor Changes

- Require `@mysten/sui` 2.36.0 or later, the first version that supports post-quantum ML-DSA-65 accounts. Upgrade `@mysten/sui` together with this package; no other change is needed.

### Patch Changes

- Updated dependencies
  - @naviprotocol/lending@2.3.0

## 0.2.1

### Patch Changes

- Read a Volo receipt that has no entry in the vault's `receipts` table as empty instead of throwing `CHAIN_QUERY_FAILED`. This needs `@mysten/sui` 2.26 or later, which reports a missing dynamic field as a structured not-found error.

## 0.2.0

### Minor Changes

- 6b7e70b: Support NAVI vaults whose default market is the idle reserve (`default_market = 0x0`). `depositPTB` no longer fails with "default pool was not found": the deposit lands in the vault's idle balance, built against a typed market of the vault (`navi_vault::deposit` still takes Storage/Pool/incentive objects on the idle branch). `withdrawPTB` pays from the idle reserve with `from_default_market = true`, as before never through a lending market (which burns a penalty); when the reserve holds less than the payout it now fails before building with the new error code `INSUFFICIENT_LIQUIDITY` (`details.availableAmount`, `details.requestedAmount`, raw units), re-reading the vault uncached before refusing. New exports in `navi`: `IDLE_MARKET`, `isIdleMarket`, `getVaultMarketTarget`, `assertIdleLiquidity`. `getVaultDefaultPool` still throws `VAULT_CONFIG_INVALID` for an idle vault, now with a message naming the idle reserve. Vaults with a lending default market build exactly the same transactions as before.

## 0.1.0

### Minor Changes

- e090862: Support a second `navi_vault` deployment. `Vault.navi` accepts optional `originalPackage` (receipt struct type prefix) and `lendingEnv` (`'prod' | 'dev'`, forwarded to every `@naviprotocol/lending` call). Omitting both keeps the production behaviour unchanged.
