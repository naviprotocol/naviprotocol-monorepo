# Aftermath 改调 amm v6：失败方式与 E2E（ENG-5208）

后端完整分析见 `naviprotocol/dex-aggregator-backend` 的 `docs/engine/aftermath-v6-failure-modes.md`（PR #839）。这里只列 SDK 这一侧。v5 那次的背景见 `aftermath-v5-failure-modes.md`。

## 背景

- 2026-11-30 Aftermath 发布 amm v6（`0xe52057ba…`，original id 仍是 `0xefe170ec…`），2026-12-02 00:00Z PoolRegistry `protocol_version` 4 → 5。
- v5（`0x93056cd8…`）的常量是 4，registry = 5 > 4，`pool_registry::assert_correct_package` abort 63。2.0.10 / 2.0.11 发出的每笔 Aftermath 交易都会失败，所以后端已在 prod 和 Stage 把 Aftermath 从所有路由里摘掉。
- 链上核对（2026-12-03）：v6 `swap::swap_exact_in` 的完整签名（参数、类型参数、返回）与 v5 逐字段相同；后端字节码对比显示 swap 路径与 v5 相同。所以 SDK 只换包地址，`Dex/aftermath.ts` 的调用不变。
- 后端 #839 只对 find_routes `version >= 22` 返回 Aftermath 路由，并在 route contracts 里给 aftermath 下发 v6。

## 失败方式

| #   | 失败方式                                                   | 后果                                                        | 处理                                                                               | 验证                                                                                                                    |
| --- | ---------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| A1  | 继续调 v5                                                  | registry = 5 > 4，abort 63                                  | `aftermathPackageId` 换成 v6                                                       | E2E：每个用例 SDK 交易成功；对照组把包换回 v5，同一笔交易 abort 63 且出错位置是 `pool_registry::assert_correct_package` |
| A2  | v6 入口参数或类型参数与 v5 不同                            | 交易构造失败或参数错位                                      | 已在链上逐字段比对 `swap_exact_in` 签名相同                                        | E2E：所有池型（2 币加权、8 币加权、3 币稳定、AUSD 3 币池）单跳与两跳都成功                                              |
| A3  | v6 输出与报价不一致                                        | 到账 ≠ 报价                                                 | swap 路径与 v5 相同；后端算价器已按 v6 对拍                                        | E2E：到账 = 参考交易（每跳直接调 v6 `swap_exact_in_direct`、min_out 0）= 合成报价 `amount_out`                          |
| A4  | 一笔交易里两个 Aftermath 包版本混用                        | `InvalidLinkage` 或其中一跳 abort 63                        | 所有 Aftermath 跳读同一个 `aftermathPackageId`（或同一个下发地址）                 | E2E 两跳用例：调用的包全是 v6                                                                                           |
| A5  | 老 SDK（version ≤ 21）拿到 Aftermath 路由                  | abort 63                                                    | 后端只对 `version >= 22` 返回 Aftermath；SDK 发 22                                 | E2E：拦截 `getQuoteInternal` 的请求，`version=22`；后端侧在 #839 验证                                                   |
| A6  | 后端尚未上线 #839 时，新 SDK 发 version 22                 | 若后端按等值匹配会丢路由                                    | 后端的门槛都是 `>=`，22 不影响其他 DEX                                             | E2E：prod find_routes `version=22` 返回 SUI→USDC 路由，且能拼出成功的交易                                               |
| A7  | route contracts 下发 v6 被拒                               | 回退内置地址；若内置还是 v5（2.0.12 之前的版本）则 abort 63 | v6 的 original id 是 `0xefe170ec…`，在 aftermath 的 lineage 表内                   | E2E：内置 v6 + 下发 v6 → `delivered`，成功；内置临时改回 v5 + 下发 v6 → 用 v6，成功                                     |
| A8  | route contracts 下发了同一 lineage 里**更旧**的包（如 v5） | SDK 按 lineage 接受，abort 63                               | SDK 不比较包版本，靠后端只下发审核过的当前包（#839 下发 v6）                       | E2E 记录：内置 v6 + 下发 v5 → 用 v5、abort 63（已知行为，不计入失败）                                                   |
| A9  | registry 再次升级（6）                                     | v6 abort 63                                                 | 若新包签名不变：后端经 route contracts 下发新包，不必发 SDK；否则发版 + 升 version | 后端 E2E                                                                                                                |

## E2E

`npx tsx tests/e2e/aftermath-v6.ts`（在 `packages/astros-aggregator-sdk` 下），主网 simulate，不签名、不广播。

- 合成路由：从链上读池子类型，先 simulate 参考交易拿到精确输出 X，再用 X 作报价、`amountLimit = ⌊0.9X⌋`、`minAmountOut = X` 让 SDK 拼交易。
- 每个用例另拼一笔对照交易（`aftermathPackageId` 临时换回 v5，报价相同），必须 abort 63 于 `pool_registry::assert_correct_package`。
- 另跑 A5–A8 的检查。

判据：SDK 交易成功、调用的包全是 v6；两笔读到的池子版本相同时，收款地址收到的币 = 参考输出 = 报价；对照组 abort 63。产物 `tests/e2e/reports/aftermath-v6-<时间>.json`，有失败时退出码 1。
