# @naviprotocol/astros-dca-sdk

## 2.1.0

### Minor Changes

- Require `@mysten/sui` 2.36.0 or later, the first version that supports post-quantum ML-DSA-65 accounts. Upgrade `@mysten/sui` together with this package; no other change is needed.

## 2.0.2

### Patch Changes

- Fix NodeNext-compatible ESM output and package entry points.

## 2.0.1

### Patch Changes

- fix address-balance coin selection

## 2.0.0-beta.1

### Patch Changes

- Prepare the Sui SDK v2 beta release with Core API gRPC coin selection,
  dry-run/execute adapters, and v2 transaction result normalization for DCA
  create/cancel PTBs.
