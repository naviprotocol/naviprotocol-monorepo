---
'@naviprotocol/astros-aggregator-sdk': patch
---

Route contracts hardening. A failed lineage lookup is not retried for 60 s, so a slow or rate-limited node costs one 5 s timeout instead of one per swap; the timed-out request is now aborted. New `swapOptions.routeContractLookup` and `originLookupFromGrpcClient(client)` let apps run lineage lookups on their own Sui node instead of the public fullnode. A delivered package older than the built-in one of the same lineage is rejected (`older_than_builtin`), so a stale delivery such as Aftermath v5 under built-in v6 no longer aborts on chain. A rejected delivery is logged with `console.warn` even when `ifPrint` is off. SpringSui hops whose non-LST side is not SUI (or with the wrong `a2b`) throw a clear SDK error. `Dex.SPRINGSUI` is documented.
