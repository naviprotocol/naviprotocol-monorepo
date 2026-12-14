---
'@naviprotocol/multiply': patch
---

Depend on the workspace versions of `@naviprotocol/astros-aggregator-sdk` (2.0.9 → 2.0.12) and `@naviprotocol/lending` (2.2.0 → 2.2.2) instead of pinned npm versions. Astros 2.0.12 calls Aftermath amm v6 and Cetus integrate v18, so a converter quote routed through Aftermath or Cetus no longer builds a transaction that aborts after their package upgrades; it also adds SpringSui routes and route-delivered contract addresses.
