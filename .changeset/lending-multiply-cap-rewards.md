---
'@naviprotocol/lending': patch
---

Return and claim rewards on Multiply positions. A Multiply position lends through its own `AccountCap`, registered in the Multiply Registry, so its rewards accrue to the Cap's address and `getUserAvailableLendingRewards(wallet)` never returned them.

- New `getUserMultiplyCaps(address)` reads the wallet's Caps from the Multiply Registry (`MULTIPLY_CAP_REGISTRY`, mainnet prod only; empty for other envs). Retired strategies are included, since their Caps can still hold rewards.
- `getUserAvailableLendingRewards` also queries each Multiply Cap in every requested market. A Registry read failure throws, the same as an E-Mode Cap read failure.
- `LendingReward` gains `accountCap`, set for rewards on an E-Mode or Multiply Cap. `claimLendingRewardsPTB` claims those with `claim_reward_with_account_cap` on that Cap and pays `owner` (the wallet). A reward's own Cap now takes precedence over `options.accountCap`, which before could claim an E-Mode reward with the wrong Cap. Rewards built without `accountCap` but with `emodeId` are claimed as before.
