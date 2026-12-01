# Cetus integrate v18 + DLMM v11（失败清单）

ENG-5208。2.0.10 正式版：Cetus CLMM 走 integrate v18（链接 CLMM v16 / move-stl v6），Cetus DLMM 走 v11；`find_routes` 的 version 从 20 提到 21。

## 背景（2026-12-01 链上核对，checkpoint 351102549）

| 包 | 旧（2.0.10-preview） | 新 | 链上状态 |
|---|---|---|---|
| Cetus integrate | v17 `0x9ee0534b…24fa`（CLMM v15、move-stl v5） | v18 `0x664e9418…fc78`（CLMM v16、move-stl v6） | GlobalConfig.package_version 仍是 15；Cetus 预告 12-11 前提到 16，到时 v17 每笔 abort 10 |
| Cetus DLMM | v10 `0x6b989f9b…151e`（move-stl v5） | v11 `0xd556a257…3cb5`（move-stl v6） | Versioned 已经是 11，v10 已不能用 |

- 两个包都是各自的最新版本（GraphQL `packageVersions`）。
- integrate v18 的 `router::swap` 与 v17 参数完全相同；DLMM v11 的 `pool::flash_swap` / `pool::repay_flash_swap` 与 v10 完全相同。只换地址。

## 失败清单

| # | 失败方式 | 后果 | 处理 | 验证 |
|---|---|---|---|---|
| S1 | v18 `router::swap` 参数或返回与 v17 不同 | 拼交易失败或 TypeMismatch | 已逐项核对签名相同 | E2E A：SDK 拼的 Cetus 交易主网 simulate 成功 |
| S2 | CLMM v16 不接受当前 GlobalConfig.package_version = 15 | 上线即全部 Cetus 路线 abort | — | E2E A |
| S3 | v18 / CLMM v16 的成交数量与 v17 不同 | 后端报价（按 v15 算价）和实际到账不一致 | — | E2E A：同一池子版本下 v17 与 v18 各 simulate 一次，到账逐整数相同 |
| S4 | DLMM v11 的 swap 签名或成交方式变了 | DLMM 路线失败 | 已核对签名相同 | E2E B：SDK 拼的 DLMM 交易主网 simulate 成功（含滑点卡死重跑） |
| S5 | 继续用 v10 | DLMM 每笔 abort（Versioned 已是 11） | 换 v11 | E2E B：同一交易换回 v10 应 abort，确认换包是必要的 |
| S6 | 同一笔交易里 CLMM v18 与 DLMM v11 链接的共享依赖版本不同 | InvalidLinkage | 两者都链接 move-stl v6、`0x714a63a0` v7 | E2E C：一笔交易里同时走 Cetus CLMM 与 DLMM，simulate 成功 |
| S7 | SDK 里其他包与 v18 / DLMM v11 共享依赖但版本不同 | 含这两个 DEX 的多路由交易 InvalidLinkage | — | E2E D：读取 AggregatorConfig 中所有包的 linkage，同一个原始包只能有一个版本 |
| S8 | 换包影响其他 DEX | 回归 | 只改 Cetus / DLMM 地址和 version | 重跑 `aftermath-v5.ts`、`new-lst-sources.ts`、`flowx-amm.ts`、`deepbook-input-fee.ts` |
| S9 | 后端不认 version 21 | 新 SDK 拿不到路由 | 后端门槛都是 `>=`，21 覆盖 19 / 20 | 后端 Stage：version=21 的 find_routes 能返回 Aftermath / 新来源 |
| S10 | preview 客户端（version 20、DLMM v10）拿到 DLMM 路线 | 每笔 abort | 后端 cetusDlmm 门槛提到 21；引擎在 Versioned ≠ 10 时本来也拒绝 cetusDlmm | 后端代码审查 + Stage |
| S11 | CLMM v16 每次 swap 多读子对象（pending 检查、BitmapState 检查、末 tick 邻居） | 后端按 v15 计数会少算，大单子对象超限 abort | 后端引擎执行版本改为 16（只多不少，对 v17 老客户端也安全） | 后端 `tests/e2e/children/cetus-v16-legacy.ts` 7/7 |
| S12 | CLMM v16 下池子有 `pending_add_liquidity` 或已迁移到 bitmap | abort 35 / 13 | 后端引擎拒绝这些池子（#823） | 后端代码审查 |
| S13 | 2.0.9 / preview 老客户端仍走 v17 | GlobalConfig 提到 16 后所有 Cetus 路线 abort 10 | 前端尽快换 2.0.10 正式版；后端按 GlobalConfig 隔离老客户端由二期升级哨兵负责 | 不在本次范围 |
| R1 | 回退 | — | 前端回退到 2.0.9（不受 DLMM / Aftermath 影响，Cetus 在 12-11 强制前可用） | — |
