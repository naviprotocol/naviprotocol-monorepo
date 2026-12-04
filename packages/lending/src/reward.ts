/**
 * Lending Reward Management for Lending Protocol
 *
 * This module provides comprehensive reward functionality for the lending protocol.
 * It handles reward calculations, claiming, and management for users who participate
 * in lending activities such as supplying assets or borrowing.
 */

import type {
  SuiClientOption,
  EnvOption,
  LendingRewardSummary,
  LendingReward,
  HistoryClaimedReward,
  LendingClaimedReward,
  TransactionResult,
  AccountCapOption,
  AccountCap,
  MarketOption,
  MarketsOption,
  EModeCap,
  ServiceOption
} from './types'
import { Transaction } from '@mysten/sui/transactions'
import { getConfig, DEFAULT_CACHE_TIME } from './config'
import {
  camelize,
  parseDevInspectResult,
  devInspectTransaction,
  normalizeCoinType,
  withSingleton,
  parseTxValue,
  requestHeaders,
  suiClient
} from './utils'
import { bcs } from '@mysten/sui/bcs'
import { getPriceFeeds } from './oracle'
import { getPools, depositCoinPTB } from './pool'
import BigNumber from 'bignumber.js'
import packageJson from '../package.json'
import { DEFAULT_MARKET_IDENTITY, getMarketConfig, loadMarketConfigs, MARKETS } from './market'
import { getUserEModeCaps } from './emode'
import { getUserMultiplyCaps, type MultiplyCap } from './account-cap'
import { buildNaviOpenApiUrl, mergeServiceHeaders, resolveNaviOpenApiEndpoint } from './services'

async function getLendingRewardsBatch(
  address: string,
  tasks: {
    address: string
    market: string
    owner: string
    emodeId?: number
    accountCap?: string
  }[],
  options?: Partial<SuiClientOption & EnvOption & ServiceOption>
): Promise<LendingReward[]> {
  const client = options?.client ?? suiClient

  const pools = await getPools({
    ...options,
    markets: await loadMarketConfigs({
      env: options?.env,
      services: (options as Partial<ServiceOption>)?.services
    }),
    cacheTime: DEFAULT_CACHE_TIME
  })

  const feeds = await getPriceFeeds(options)

  const rewardsList: {
    userClaimableReward: number
    userClaimedReward?: string
    option: number
    ruleIds: string[]
    assetCoinType: string
    rewardCoinType: string
    assetId: number
    market: string
    owner: string
    address: string
    emodeId?: number
    accountCap?: string
  }[] = []

  // Per-task independent devInspect: previously all market + EMode cap moveCalls
  // were packed into one PTB with a single devInspect, so any sub-call abort
  // (a market not wired for incentive_v3, or an expired/mismatched EMode
  // accountCap) collapsed the whole batch to [] silently. Now each task runs its
  // own devInspect with try/catch isolation: one failure only skips that task
  // and does not take down the rest (matching the legacy navi-sdk per-market,
  // mutually-independent semantics). Failures are logged, not silently swallowed.
  await Promise.all(
    tasks.map(async (task) => {
      try {
        const config = await getConfig({
          ...options,
          cacheTime: DEFAULT_CACHE_TIME,
          market: task.market
        })
        const tx = new Transaction()
        tx.moveCall({
          target: `${config.uiGetter}::incentive_v3_getter::get_user_atomic_claimable_rewards`,
          arguments: [
            tx.object('0x06'), // Clock object
            tx.object(config.storage), // Protocol storage
            tx.object(config.incentiveV3), // Incentive V3 contract
            tx.pure.address(task.address) // User address
          ]
        })

        const result = await devInspectTransaction(client, {
          transactionBlock: tx,
          sender: address
        })

        const item = result?.results?.[0]
        if (!item) {
          // No result for this task (abort/empty): skip it, does not affect others.
          return
        }

        const rewardsData = parseDevInspectResult<
          [string[], string[], number[], string[], number[]]
        >({ results: [item] } as any, [
          bcs.vector(bcs.string()), // Asset coin types
          bcs.vector(bcs.string()), // Reward coin types
          bcs.vector(bcs.u8()), // Reward options
          bcs.vector(bcs.Address), // Rule IDs
          bcs.vector(bcs.u256()) // Claimable amounts
        ])

        if (rewardsData.length === 5 && Array.isArray(rewardsData[0])) {
          const count = rewardsData[0].length
          for (let i = 0; i < count; i++) {
            const feed = feeds.find(
              (feed) => normalizeCoinType(feed.coinType) === normalizeCoinType(rewardsData[1][i])
            )
            const pool = pools.find(
              (pool) =>
                normalizeCoinType(pool.coinType) === normalizeCoinType(rewardsData[0][i]) &&
                pool.market === task.market
            )
            if (!feed || !pool) {
              continue
            }
            rewardsList.push({
              assetId: pool.id,
              assetCoinType: normalizeCoinType(rewardsData[0][i]),
              rewardCoinType: normalizeCoinType(rewardsData[1][i]),
              option: Number(rewardsData[2][i]),
              userClaimableReward: Number(rewardsData[4][i]) / Math.pow(10, feed.priceDecimal),
              ruleIds: Array.isArray(rewardsData[3][i])
                ? (rewardsData[3][i] as any)
                : [rewardsData[3][i]],
              market: task.market,
              owner: task.owner,
              address: task.address,
              emodeId: task.emodeId,
              accountCap: task.accountCap
            })
          }
        }
      } catch (e) {
        // A single task failure must not take down the whole batch; log it explicitly rather than swallow.
        console.error(
          `[lending] getLendingRewardsBatch task failed (market=${task.market}, address=${task.address}):`,
          e
        )
      }
    })
  )

  return rewardsList
}

/**
 * Get user's available lending rewards
 *
 * This function retrieves all available rewards for a user from the lending protocol.
 * It uses devInspect to simulate the reward calculation and returns detailed
 * information about claimable rewards for each asset and reward type.
 *
 * @param address - User's wallet address or account cap
 * @param options - Optional client and environment configuration
 * @returns Array of lending rewards available for claiming
 */
export async function getUserAvailableLendingRewards(
  address: string | AccountCap,
  options?: Partial<SuiClientOption & EnvOption & MarketsOption & ServiceOption>
): Promise<LendingReward[]> {
  const markets = (options?.markets || [MARKETS.main]).map((identity) => {
    return getMarketConfig(identity, { env: options?.env || 'prod' })
  })

  // Do not silently swallow E-Mode or Multiply cap failures: the previous catch fell
  // back to an empty array, silently dropping Cap reward tasks (and masking
  // real endpoint/RPC errors). Throw so callers are aware instead of
  // returning incomplete results.
  // Cap lists change when the wallet opens a position, so they are cached for a few minutes, not
  // for the life of the process.
  const capOptions = { ...options, cacheTime: DEFAULT_CACHE_TIME }
  const [emodeCaps, multiplyCaps]: [EModeCap[], MultiplyCap[]] = await Promise.all([
    getUserEModeCaps(address, capOptions),
    getUserMultiplyCaps(address, capOptions)
  ])

  const tasks: Parameters<typeof getLendingRewardsBatch>[1] = markets
    .map((market) => {
      return {
        address,
        owner: address,
        market: market.key
      }
    })
    .concat(
      emodeCaps
        .filter((cap) => {
          return !!markets.find((market) => market.id === cap.marketId)
        })
        .map((cap) => {
          const market = getMarketConfig(cap.marketId, { env: options?.env || 'prod' })
          return {
            address: cap.accountCap,
            owner: address,
            market: market.key,
            emodeId: cap.emodeId,
            accountCap: cap.accountCap
          }
        })
    )
    .concat(
      // A Multiply Cap lends in its strategy's market only. A strategy this SDK does not know yet
      // has no market here, so every requested market is queried rather than missing its rewards.
      multiplyCaps.flatMap((cap) =>
        markets
          .filter((market) => !cap.market || market.key === cap.market)
          .map((market) => ({
            address: cap.accountOwner,
            owner: address,
            market: market.key,
            accountCap: cap.accountCap
          }))
      )
    )

  return await getLendingRewardsBatch(address, tasks, options)
}

/**
 * Summarize lending rewards by asset and reward type
 *
 * This function aggregates rewards by asset ID and reward type, providing
 * a summary view of all available rewards for easier display and management.
 *
 * @param rewards - Array of lending rewards to summarize
 * @returns Array of summarized reward information grouped by asset and type
 */
export function summaryLendingRewards(rewards: LendingReward[]): LendingRewardSummary[] {
  // Aggregate rewards by asset ID, reward type, and coin type
  const agg = new Map<
    string,
    { assetId: number; rewardType: number; coinType: string; total: number; market: string }
  >()

  rewards.forEach((reward) => {
    const assetId = reward.assetId
    const rewardType = reward.option
    const key = `${assetId}-${rewardType}-${reward.rewardCoinType}-${reward.market}`
    if (agg.has(key)) {
      agg.get(key)!.total += reward.userClaimableReward
    } else {
      agg.set(key, {
        assetId,
        rewardType,
        coinType: reward.rewardCoinType,
        total: Number(reward.userClaimableReward),
        market: reward.market
      })
    }
  })

  // Group rewards by asset ID and reward type
  const groupMap = new Map<
    string,
    { assetId: number; rewardType: number; market: string; rewards: Map<string, number> }
  >()
  for (const { assetId, rewardType, coinType, total, market } of agg.values()) {
    const groupKey = `${assetId}-${rewardType}-${market}`
    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, { assetId, rewardType, market, rewards: new Map<string, number>() })
    }
    const rewardMap = groupMap.get(groupKey)!
    rewardMap.rewards.set(coinType, (rewardMap.rewards.get(coinType) || 0) + total)
  }

  // Convert to summary format
  return Array.from(groupMap.values()).map((group) => ({
    assetId: group.assetId,
    rewardType: group.rewardType,
    market: group.market,
    rewards: Array.from(group.rewards.entries()).map(([coinType, available]) => ({
      coinType,
      available: available.toFixed(6)
    }))
  }))
}

/**
 * Get user's total claimed rewards in USD value
 *
 * Fetches the total amount of rewards that a user has claimed historically,
 * converted to USD value for easy comparison and display.
 *
 * @param address - User's wallet address or account cap
 * @returns Object containing total claimed rewards in USD
 */
export const getUserTotalClaimedReward = withSingleton(
  async (
    address: string | AccountCap,
    options?: Partial<MarketOption & ServiceOption>
  ): Promise<{
    USDValue: number
  }> => {
    const endpoint = resolveNaviOpenApiEndpoint(options)
    const url = buildNaviOpenApiUrl(
      `/navi/user/total_claimed_reward?userAddress=${address}&sdk=${packageJson.version}&market=${options?.market || DEFAULT_MARKET_IDENTITY}`,
      options
    )
    const res = await fetch(url, {
      headers: mergeServiceHeaders(requestHeaders, endpoint)
    }).then((res) => res.json())
    return res.data
  }
)

/**
 * Get user's claimed reward history
 *
 * Retrieves a paginated list of all rewards that a user has claimed historically.
 * Useful for tracking reward history and generating reports.
 *
 * @param address - User's wallet address or account cap
 * @param options - Pagination options (page number and size)
 * @returns Object containing claimed reward history and pagination cursor
 */
export const getUserClaimedRewardHistory = withSingleton(
  async (
    address: string | AccountCap,
    options?: Partial<
      MarketOption & {
        page: number
        size: number
      } & ServiceOption
    >
  ): Promise<{
    data: HistoryClaimedReward[]
    cursor?: string
  }> => {
    const endpoint = resolveNaviOpenApiEndpoint(options)
    const url = buildNaviOpenApiUrl(
      `/navi/user/rewards?userAddress=${address}&page=${options?.page || 1}&pageSize=${options?.size || 400}&sdk=${packageJson.version}&market=${options?.market || DEFAULT_MARKET_IDENTITY}`,
      options
    )
    const res = await fetch(url, {
      headers: mergeServiceHeaders(requestHeaders, endpoint)
    }).then((res) => res.json())
    return camelize({
      data: res.data.rewards
    })
  }
)

/**
 * Claim lending rewards in the PTB (Programmable Transaction Block)
 *
 * This function adds operations to a transaction block to claim rewards from the lending protocol.
 * It supports different claiming methods including direct claiming, claiming with
 * account capabilities, and custom coin handling (transfer or deposit).
 *
 * @param tx - The transaction block to add reward claiming operations to
 * @param rewards - Array of rewards to claim
 * @param options - Optional configuration including account capabilities and custom coin handling
 * @param options.customCoinReceive.type - The type of custom coin handling, can be 'transfer', 'depositNAVI' or 'skip'
 * @param options.customCoinReceive.transfer - The address to transfer the reward to, only used when options.customCoinReceive.type is 'transfer'
 * @param options.customCoinReceive.depositNAVI.fallbackReceiveAddress - The address to transfer the reward to if the pool is full, only used when options.customCoinReceive.type is 'depositNAVI'
 * @returns Array of claimed reward coins and their identifiers
 * @throws Error if reward fund not found or invalid configuration
 */
export async function claimLendingRewardsPTB(
  tx: Transaction,
  rewards: LendingReward[],
  options?: Partial<
    EnvOption &
      AccountCapOption &
      ServiceOption &
      MarketOption & {
        customCoinReceive?: {
          type: 'transfer' | 'depositNAVI' | 'skip'
          transfer?: string | TransactionResult
          depositNAVI?: {
            fallbackReceiveAddress?: string
          }
        }
      }
  >
) {
  const pools = await getPools({
    ...options,
    markets: await loadMarketConfigs({
      env: options?.env,
      services: (options as Partial<ServiceOption>)?.services
    }),
    cacheTime: DEFAULT_CACHE_TIME
  })

  // Group rewards by reward coin type and collect asset IDs and rule IDs
  const rewardMap = new Map<
    string,
    {
      assetIds: string[]
      ruleIds: string[]
      amount: number
      market: string
      owner: string
      isEMode: boolean
      /** The Cap the reward accrued to; claimed with it and paid to `owner` */
      accountCap?: string
    }
  >()

  for (const reward of rewards) {
    const { rewardCoinType, ruleIds, market, owner, address, emodeId } = reward

    const key = `${rewardCoinType}___${address}__${market}`

    for (const ruleId of ruleIds) {
      if (!rewardMap.has(key)) {
        rewardMap.set(key, {
          assetIds: [],
          ruleIds: [],
          amount: 0,
          market,
          owner,
          isEMode: typeof emodeId !== 'undefined',
          // Rewards built before `accountCap` existed carry only `emodeId`; their `address` is the Cap.
          accountCap: reward.accountCap ?? (typeof emodeId !== 'undefined' ? address : undefined)
        })
      }

      const group = rewardMap.get(key)!
      group.assetIds.push(reward.assetCoinType.replace('0x', ''))
      group.ruleIds.push(ruleId)
      group.amount += reward.userClaimableReward
    }
  }

  const rewardCoins = [] as LendingClaimedReward[]

  // Process each reward coin type
  for (const [
    rewardCoinType,
    { assetIds, ruleIds, amount, market, owner, isEMode, accountCap }
  ] of rewardMap) {
    const config = await getConfig({
      ...options,
      cacheTime: DEFAULT_CACHE_TIME,
      market
    })
    const coinType = rewardCoinType.split('___')[0]
    const filterPools = pools.filter(
      (p) => normalizeCoinType(p.suiCoinType) === normalizeCoinType(coinType)
    )
    filterPools.sort((a, b) => (a.market === market ? -1 : 1))
    const pool = filterPools[0]

    const matchedRewardFund = config.rewardFunds[normalizeCoinType(coinType)]

    if (!matchedRewardFund) {
      throw new Error(`No matching rewardFund found for reward coin: ${coinType} ${market}`)
    }

    // Validate configuration
    if (options?.accountCap && !options.customCoinReceive) {
      throw new Error('customCoinReceive is required when accountCap is provided')
    }

    // Handle custom coin receiving logic
    if (options?.customCoinReceive) {
      let rewardBalance

      // A reward that accrued to a Cap is claimed with that Cap, whatever `options.accountCap` says.
      const claimCap = accountCap ?? options.accountCap
      if (claimCap) {
        rewardBalance = tx.moveCall({
          target: `${config.package}::incentive_v3::claim_reward_with_account_cap`,
          arguments: [
            tx.object('0x06'), // Clock object
            tx.object(config.incentiveV3), // Incentive V3 contract
            tx.object(config.storage), // Protocol storage
            tx.object(matchedRewardFund), // Reward fund
            tx.pure.vector('string', assetIds), // Asset IDs
            tx.pure.vector('address', ruleIds), // Rule IDs
            parseTxValue(claimCap, tx.object) // Account capability
          ],
          typeArguments: [coinType]
        })
      } else {
        rewardBalance = tx.moveCall({
          target: `${config.package}::incentive_v3::claim_reward`,
          arguments: [
            tx.object('0x06'), // Clock object
            tx.object(config.incentiveV3), // Incentive V3 contract
            tx.object(config.storage), // Protocol storage
            tx.object(matchedRewardFund), // Reward fund
            tx.pure.vector('string', assetIds), // Asset IDs
            tx.pure.vector('address', ruleIds) // Rule IDs
          ],
          typeArguments: [coinType]
        })
      }

      // Convert balance to coin object
      const [rewardCoin]: any = tx.moveCall({
        target: '0x2::coin::from_balance',
        arguments: [rewardBalance],
        typeArguments: [coinType]
      })

      // Handle different custom coin receiving types
      if (options?.customCoinReceive.type === 'transfer') {
        if (!options.customCoinReceive.transfer) {
          throw new Error('customCoinReceive.transfer is required')
        }
        tx.transferObjects(
          [rewardCoin],
          parseTxValue(options.customCoinReceive.transfer, tx.pure.address)
        )
      }
      if (options?.customCoinReceive.type === 'depositNAVI') {
        const supplyAmount = BigNumber(pool.totalSupplyAmount).shiftedBy(-9)
        const cap = BigNumber(pool.supplyCapCeiling).shiftedBy(-27)

        // if the pool is full, transfer the reward to the fallback receive address
        if (
          supplyAmount.plus(amount).isGreaterThan(cap) &&
          !!options?.customCoinReceive.depositNAVI?.fallbackReceiveAddress
        ) {
          tx.transferObjects(
            [rewardCoin],
            tx.pure.address(options.customCoinReceive.depositNAVI.fallbackReceiveAddress)
          )
        } else {
          await depositCoinPTB(tx, pool, rewardCoin, {
            ...options,
            market: pool.market
          })
        }
      } else {
        rewardCoins.push({
          coin: rewardCoin,
          identifier: pool,
          owner,
          isEMode
        })
      }
    } else {
      // Standard reward claiming without custom handling
      const claimCap = accountCap ?? options?.accountCap
      if (claimCap) {
        const rewardBalance = tx.moveCall({
          target: `${config.package}::incentive_v3::claim_reward_with_account_cap`,
          arguments: [
            tx.object('0x06'), // Clock object
            tx.object(config.incentiveV3), // Incentive V3 contract
            tx.object(config.storage), // Protocol storage
            tx.object(matchedRewardFund), // Reward fund
            tx.pure.vector('string', assetIds), // Asset IDs
            tx.pure.vector('address', ruleIds), // Rule IDs
            parseTxValue(claimCap, tx.object) // Account capability
          ],
          typeArguments: [coinType]
        })

        const [rewardCoin]: any = tx.moveCall({
          target: '0x2::coin::from_balance',
          arguments: [rewardBalance],
          typeArguments: [coinType]
        })

        tx.transferObjects(
          [rewardCoin],
          parseTxValue(accountCap ? owner : options?.accountCap || owner, tx.pure.address)
        )
      } else {
        tx.moveCall({
          target: `${config.package}::incentive_v3::claim_reward_entry`,
          arguments: [
            tx.object('0x06'), // Clock object
            tx.object(config.incentiveV3), // Incentive V3 contract
            tx.object(config.storage), // Protocol storage
            tx.object(matchedRewardFund), // Reward fund
            tx.pure.vector('string', assetIds), // Asset IDs
            tx.pure.vector('address', ruleIds) // Rule IDs
          ],
          typeArguments: [coinType]
        })
      }
    }
  }
  return rewardCoins
}
