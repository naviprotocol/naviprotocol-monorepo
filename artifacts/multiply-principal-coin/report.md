# Multiply principal coin choice: mainnet simulation

- SDK `@naviprotocol/multiply@0.4.0`, commit `fc67368e41fa825f1445266d9a68cfcac23d530d`
- Wallet `0x961df8c1c8261ac6047f876b650730c713bcc46fe3e2e383aac52e9f4ea519db`, constraints `{"minHealthFactor":"1.05","maxSlippageBps":50}`
- 2026-12-04T10:41:39.463Z to 2026-12-04T10:44:29.370Z. Unsigned `simulateTransaction` only: nothing signed or broadcast.
- Result: **PASS** (12/12 scenarios, 10/10 rejection/echo checks)

## Positions before

| Strategy | Collateral | Debt | HF | Leverage |
| --- | --- | --- | --- | --- |
| main-vsui-sui | 2839046476 | 2019677235 | 1.307294639422 | 3.464917077598 |
| main-hasui-sui | 1987386105 | 1120015577 | 1.330820400500 | 2.291276958167 |
| main-usdsui-usdc | 11224542 | 9260600 | 1.054505273956 | 5.715312366658 |
| isolated-vsui-sui | 2976640795 | 2128633530 | 1.300494378358 | 3.510159544446 |

## Scenarios (quote + buildPTB + simulation)

| Strategy | Scenario | Echo | Inputs | Swap | Outputs | minOutputs | Received (gas added back) | Simulation | Pass |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| main-vsui-sui | add_principal-SUI | SUI | 200000000 SUI | 595172082 SUI -> 555491458 vSUI | - | - | -200000000 SUI<br>0 vSUI | success | PASS |
| main-vsui-sui | add_principal-vSUI | vSUI | 200000000 vSUI | 423302882 SUI -> 395034358 vSUI | - | - | -1100000000 SUI<br>827538271 vSUI | success | PASS |
| main-vsui-sui | remove_principal-SUI | SUI | - | 282982191 vSUI -> 302847138 SUI | 101514236 SUI | 100000000 SUI | 101514236 SUI<br>0 vSUI | success | PASS |
| main-vsui-sui | remove_principal-vSUI | vSUI | - | 201410962 vSUI -> 215549725 SUI | 100000000 vSUI<br>1077749 SUI | 100000000 vSUI | 1077749 SUI<br>100000000 vSUI | success | PASS |
| main-vsui-sui | close-SUI | SUI | - | 2839046477 vSUI -> 3038343511 SUI | 1018666176 SUI | 1003271490 SUI | 1018666167 SUI<br>0 vSUI | success | PASS |
| main-vsui-sui | close-vSUI | vSUI | - | 1896872699 vSUI -> 2030030471 SUI | 942173778 vSUI<br>10353122 SUI | 942173778 vSUI | 10353110 SUI<br>942173778 vSUI | success | PASS |
| isolated-vsui-sui | add_principal-SUI | SUI | 200000000 SUI | 601258403 SUI -> 561112600 vSUI | - | - | -200000000 SUI<br>0 vSUI | success | PASS |
| isolated-vsui-sui | add_principal-vSUI | vSUI | 200000000 vSUI | 429979400 SUI -> 401275024 vSUI | - | - | -1100000000 SUI<br>827538271 vSUI | success | PASS |
| isolated-vsui-sui | remove_principal-SUI | SUI | - | 285993489 vSUI -> 306069825 SUI | 101530350 SUI | 100000000 SUI | 101530350 SUI<br>0 vSUI | success | PASS |
| isolated-vsui-sui | remove_principal-vSUI | vSUI | - | 204626965 vSUI -> 218991486 SUI | 100000000 vSUI<br>1094958 SUI | 100000000 vSUI | 1094958 SUI<br>100000000 vSUI | success | PASS |
| isolated-vsui-sui | close-SUI | SUI | - | 2976640795 vSUI -> 3185596755 SUI | 1056963106 SUI | 1040821258 SUI | 1056963102 SUI<br>0 vSUI | success | PASS |
| isolated-vsui-sui | close-vSUI | vSUI | - | 1999203968 vSUI -> 2139545249 SUI | 977436827 vSUI<br>10911594 SUI | 977436827 vSUI | 10911587 SUI<br>977436827 vSUI | success | PASS |

The vSUI add_principal stakes 1.1 SUI through Volo earlier in the same PTB, because the wallet holds no vSUI. Its SUI and vSUI receipts are therefore not payouts.

## Rejection and echo checks (quote only)

| Strategy | Check | Expected | Got | Pass |
| --- | --- | --- | --- | --- |
| main-vsui-sui | remove_principal outputCoinType=USDC | UNSUPPORTED_OUTPUT_COIN | UNSUPPORTED_OUTPUT_COIN | PASS |
| main-vsui-sui | close outputCoinType=USDC | UNSUPPORTED_OUTPUT_COIN | UNSUPPORTED_OUTPUT_COIN | PASS |
| main-vsui-sui | add_principal inputCoinType=USDC | UNSUPPORTED_INPUT_COIN | UNSUPPORTED_INPUT_COIN | PASS |
| main-vsui-sui | close outputCoinType=0x2::sui::SUI echoes the normalized type | SUI | SUI | PASS |
| main-vsui-sui | buildPTB after changing a quoted outputCoinType | INVALID_QUOTE | INVALID_QUOTE | PASS |
| isolated-vsui-sui | remove_principal outputCoinType=USDC | UNSUPPORTED_OUTPUT_COIN | UNSUPPORTED_OUTPUT_COIN | PASS |
| isolated-vsui-sui | close outputCoinType=USDC | UNSUPPORTED_OUTPUT_COIN | UNSUPPORTED_OUTPUT_COIN | PASS |
| isolated-vsui-sui | add_principal inputCoinType=USDC | UNSUPPORTED_INPUT_COIN | UNSUPPORTED_INPUT_COIN | PASS |
| isolated-vsui-sui | close outputCoinType=0x2::sui::SUI echoes the normalized type | SUI | SUI | PASS |
| isolated-vsui-sui | buildPTB after changing a quoted outputCoinType | INVALID_QUOTE | INVALID_QUOTE | PASS |

Per-scenario quotes and simulation summaries are under `<strategy>/`. `manifest.json` lists every file with its SHA-256.
