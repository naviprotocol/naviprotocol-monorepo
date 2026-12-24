# @naviprotocol/astros-dca-sdk

## 2.0.3

### Patch Changes

- Raise the minimum `@mysten/sui` from 2.0.0 to 2.16.0, the same as the other NAVI SDKs. Post-quantum (ML-DSA-65) accounts need `@mysten/sui` 2.36.0 or later.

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
