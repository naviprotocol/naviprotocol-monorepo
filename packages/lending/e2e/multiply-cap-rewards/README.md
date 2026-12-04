# Multiply AccountCap rewards: E2E (2026-12-03)

A Multiply position lends through its own `AccountCap`, registered in the Multiply Registry. Its rewards accrue to the Cap, which `getUserAvailableLendingRewards(wallet)` did not query. Every check here is read-only or a simulation: nothing is signed or broadcast.

Sample wallet: `0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db` (8 Multiply Caps).

| Check | Script | Evidence | Result |
| --- | --- | --- | --- |
| Every Cap in the Multiply Registry is a lending `AccountCap` whose `owner` field equals its object id, held by the registered wallet | `verify_caps.py` | `caps-evidence.json` | 41 Caps / 16 wallets, all equal |
| Strategy markets come from open-api's `/navi/multiply/config`: strategy 9 (isolated vSUI/SUI, not in the built-in table) maps to `vsui-sui`; with open-api unreachable the built-in table is used; a strategy listed under two markets, or under an unknown market, has none | `strategy-markets-e2e.mts` | `strategy-markets-e2e.json` | Wallet `0xc41d…d9fe`, 5 Caps: Cap 9 is queried in 1 market with the config and 13 without, with the same 16 reward rows. One config request for repeated reads, no query string. Run against production open-api on 2026-12-04 (also passed against a local `next dev` of open-api main) |
| Before the change: rewards sit on the Caps and the wallet query misses them | `cap-rewards.mts` | `cap-rewards-before.json` | 6 of 8 Caps hold CERT rewards, `inWalletQuery=false` for all |
| Every Cap holds balances and rewards in its strategy's market only (the rule behind the strategy → market table) | `verify-cap-markets.mts` | `cap-markets.json` | 41/41 Caps, 533 reads (every Cap × 13 markets, one market per read) |
| After the change: the wallet query includes them | `cap-rewards.mts` | `cap-rewards-after.json` | `inWalletQuery=true` for all 6; 29 rows, the same as querying every Cap in every market, from 29 query tasks instead of 125 |
| Review fixes: the E-Mode and Multiply Cap lists are read again after 5 minutes | `review-fixes-e2e.mts` | `review-fixes-e2e.json` (`cache`) | One read each at first and at +4 min, a second at +5 min 1 s (clock moved forward, chain reads real) |
| Review fixes: a registered Cap held by another wallet, and one Cap under two strategy keys | `review-fixes-e2e.mts` | `review-fixes-e2e.json` (`foreignAndDuplicate`) | Registry result extended with both; the foreign Cap is left out, the duplicate listed once, rewards equal the unmodified Registry's (29 rows) and the claim succeeds. Claiming the foreign Cap's rewards, as the reviewed version would, is rejected by the node: `Transaction was not signed by the correct sender` |
| After the change: claim everything the way the lending front end does (one PTB, one `claimLendingRewardsPTB` per market), plain and with `customCoinReceive` | `claim-all-e2e.mts` | `claim-all-e2e.json` | Both simulations succeed; every Cap with rewards is claimed with `claim_reward_with_account_cap`; every balance change is on the wallet |

Reproduce from `packages/lending` after `pnpm install`:

```bash
python3 -I e2e/multiply-cap-rewards/verify_caps.py e2e/multiply-cap-rewards/caps-evidence.json
```

```bash
npx tsx e2e/multiply-cap-rewards/verify-cap-markets.mts e2e/multiply-cap-rewards/caps-evidence.json e2e/multiply-cap-rewards/cap-markets.json
```

```bash
npx tsx e2e/multiply-cap-rewards/cap-rewards.mts e2e/multiply-cap-rewards/caps-evidence.json e2e/multiply-cap-rewards/cap-rewards-after.json
```

```bash
npx tsx e2e/multiply-cap-rewards/review-fixes-e2e.mts 0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db e2e/multiply-cap-rewards/caps-evidence.json e2e/multiply-cap-rewards/review-fixes-e2e.json
```

```bash
npx tsx e2e/multiply-cap-rewards/strategy-markets-e2e.mts https://open-api.naviprotocol.io/api 0xc41d2d2b2988e00f9b64e7c41a5e70ef58a3ef835703eeb6bf1bd17a9497d9fe e2e/multiply-cap-rewards/strategy-markets-e2e.json
```

```bash
npx tsx e2e/multiply-cap-rewards/claim-all-e2e.mts 0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db e2e/multiply-cap-rewards/claim-all-e2e.json
```

`claim-all-e2e.mts` exits non-zero when a Cap reward is missing, a Cap is not claimed, a simulation fails, or a balance change lands off the wallet. Amounts grow between runs as rewards accrue. `caps-evidence.json` is the Registry as read on 2026-12-03; rerun `verify_caps.py` to pick up Caps opened since. The public fullnode can rate-limit after many reads (`fetch failed`); a reward task that fails is skipped and logged, so rerun before reading a lower row count as a regression.

Covered by the sample wallet: a Cap holding no rewards (no row, no claim), rewards on several Caps and coins (one claim per Cap and coin), E-Mode and Multiply Caps in the same PTB. The foreign and duplicate Caps are injected into the Registry read result, since the chain Registry holds neither case today; the Cap objects, rewards and claims behind them are real. Strategy 9's Cap holds no rewards yet, so the equal reward rows show nothing is lost elsewhere, not a claim on it. The bad-config case serves the real config with two entries edited from a local server. Not exercised: an unreadable Registry, where `getUserMultiplyCaps` throws and the reward query fails with it.
