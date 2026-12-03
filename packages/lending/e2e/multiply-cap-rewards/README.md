# Multiply AccountCap rewards: E2E (2026-12-03)

A Multiply position lends through its own `AccountCap`, registered in the Multiply Registry. Its rewards accrue to the Cap, which `getUserAvailableLendingRewards(wallet)` did not query. Every check here is read-only or a simulation: nothing is signed or broadcast.

Sample wallet: `0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db` (8 Multiply Caps).

| Check | Script | Evidence | Result |
| --- | --- | --- | --- |
| Every Cap in the Multiply Registry is a lending `AccountCap` whose `owner` field equals its object id, held by the registered wallet | `verify_caps.py` | `caps-evidence.json` | 41 Caps / 16 wallets, all equal |
| Before the change: rewards sit on the Caps and the wallet query misses them | `cap-rewards.mts` | `cap-rewards-before.json` | 6 of 8 Caps hold CERT rewards, `inWalletQuery=false` for all |
| After the change: the wallet query includes them | `cap-rewards.mts` | `cap-rewards-after.json` | `inWalletQuery=true` for all 6 |
| After the change: claim everything the way the lending front end does (one PTB, one `claimLendingRewardsPTB` per market), plain and with `customCoinReceive` | `claim-all-e2e.mts` | `claim-all-e2e.json` | Both simulations succeed; every Cap with rewards is claimed with `claim_reward_with_account_cap`; every balance change is on the wallet |

Reproduce from `packages/lending` after `pnpm install`:

```bash
python3 -I e2e/multiply-cap-rewards/verify_caps.py e2e/multiply-cap-rewards/caps-evidence.json
```

```bash
npx tsx e2e/multiply-cap-rewards/cap-rewards.mts e2e/multiply-cap-rewards/caps-evidence.json e2e/multiply-cap-rewards/cap-rewards-after.json
```

```bash
npx tsx e2e/multiply-cap-rewards/claim-all-e2e.mts 0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db e2e/multiply-cap-rewards/claim-all-e2e.json
```

`claim-all-e2e.mts` exits non-zero when a Cap reward is missing, a Cap is not claimed, a simulation fails, or a balance change lands off the wallet. Amounts grow between runs as rewards accrue.

Covered by the sample wallet: a Cap holding no rewards (no row, no claim), rewards on several Caps and coins (one claim per Cap and coin), E-Mode and Multiply Caps in the same PTB. Not exercised: an unreadable Registry, where `getUserMultiplyCaps` throws and the reward query fails with it.
