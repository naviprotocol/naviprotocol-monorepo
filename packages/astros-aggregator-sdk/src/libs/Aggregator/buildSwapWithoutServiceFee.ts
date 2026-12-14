import { Transaction, TransactionResult } from '@mysten/sui/transactions'
import { Quote, SingleCoinTransactionResult } from '../../types'
import { AggregatorConfig } from './config'
import { Dex } from '../../types'
import { makeCETUSPTB as _makeCETUSPTB } from './Dex/cetus'
import { makeTurbosPTB as _makeTurbosPTB } from './Dex/turbos'
import { makeKriyaV2PTB as _makeKriyaV2PTB } from './Dex/KriyaV2'
import { makeKriyaV3PTB as _makeKriyaV3PTB } from './Dex/kriyaV3'
import { makeAftermathPTB as _makeAftermathPTB } from './Dex/aftermath'
import { makeDeepbookPTB as _makeDeepbookPTB } from './Dex/deepbook'
import { makeBluefinPTB as _makeBluefinPTB } from './Dex/bluefin'
import { makeMAGMAPTB as _makeMAGMAPTB } from './Dex/magma'
import { makeVSUIPTB as _makeVSUIPTB } from './Dex/vSui'
import { makeAlphafiPTB as _makeAlphafiPTB } from './Dex/alphafi'
import { makeSpringSuiPTB as _makeSpringSuiPTB } from './Dex/springSui'
import { makeHaWalPTB as _makeHaWalPTB } from './Dex/haWal'
import { makeAfSuiPTB as _makeAfSuiPTB } from './Dex/afSui'
import { makeFlowxAmmPTB as _makeFlowxAmmPTB } from './Dex/flowxAmm'
import { makeHASUIPTB as _makeHASUIPTB } from './Dex/haSui'
import { makeMomentumPTB as _makeMomentumPTB } from './Dex/momentum'
import { getRemotePositiveSlippageSetting } from './getPositiveSlippageSetting'
import { makeFLOWXPTB as _makeFLOWXPTB } from './Dex/flowx'
import { makeMAGMAALMMPTB as _makeMAGMAALMMPTB } from './Dex/magmaAlmm'
import { makeCetusDlmmPTB as _makeCetusDlmmPTB } from './Dex/cetusDlmm'
import { parsePoolTypeArgs } from './utils'
import { moveCallTransferNonzero } from '../PTB/commonFunctions'
import type { SwapOptions } from '../../types'
import { resolveRouteContracts, scopedBuilder } from './routeContracts'
import { normalizeStructTag } from '@mysten/sui/utils'

const SUI_TYPE = normalizeStructTag('0x2::sui::SUI')
/**
 * Build a swap transaction without service fee
 * @param userAddress - The address of the user
 * @param txb - The transaction builder
 * @param coinIn - The input coin
 * @param quote
 * @param minAmountOut - The minimum amount out
 * @param referral - The referral
 * @param ifPrint - If print
 * @returns
 */
export async function buildSwapWithoutServiceFee(
  userAddress: string,
  txb: Transaction,
  coinIn: TransactionResult,
  quote: Quote,
  minAmountOut: number,
  referral: number = 0,
  ifPrint: boolean = true,
  swapOptions?: Pick<SwapOptions, 'services' | 'routeContractLookup'>
): Promise<SingleCoinTransactionResult> {
  const tokenA = quote.from
  const tokenB = quote.target
  const allPaths = JSON.parse(JSON.stringify(quote.routes))

  // Contract addresses delivered with the route (see routeContracts.ts): each DEX builder runs with
  // its verified override applied only for the duration of the call; anything unverified uses the built-in address.
  const { overrides, decisions } = await resolveRouteContracts(quote, {
    lookup: swapOptions?.routeContractLookup
  })
  if (ifPrint && decisions.length) console.log('route contracts:', decisions)
  // A rejected delivery is worth seeing even without ifPrint: if the built-in package is stale the swap aborts on chain.
  const rejected = decisions.filter((d) => d.used === 'builtin')
  if (rejected.length)
    console.warn('route contracts: delivered package rejected, using built-in', rejected)
  const makeCETUSPTB = scopedBuilder(overrides, Dex.CETUS, _makeCETUSPTB)
  const makeTurbosPTB = scopedBuilder(overrides, Dex.TURBOS, _makeTurbosPTB)
  const makeKriyaV2PTB = scopedBuilder(overrides, Dex.KRIYA_V2, _makeKriyaV2PTB)
  const makeKriyaV3PTB = scopedBuilder(overrides, Dex.KRIYA_V3, _makeKriyaV3PTB)
  const makeAftermathPTB = scopedBuilder(overrides, Dex.AFTERMATH, _makeAftermathPTB)
  const makeDeepbookPTB = scopedBuilder(overrides, Dex.DEEPBOOK, _makeDeepbookPTB)
  const makeBluefinPTB = scopedBuilder(overrides, Dex.BLUEFIN, _makeBluefinPTB)
  const makeMAGMAPTB = scopedBuilder(overrides, Dex.MAGMA, _makeMAGMAPTB)
  const makeVSUIPTB = scopedBuilder(overrides, Dex.VSUI, _makeVSUIPTB)
  const makeAlphafiPTB = scopedBuilder(overrides, Dex.ALPHAFI, _makeAlphafiPTB)
  const makeSpringSuiPTB = scopedBuilder(overrides, Dex.SPRINGSUI, _makeSpringSuiPTB)
  const makeHaWalPTB = scopedBuilder(overrides, Dex.HAWAL, _makeHaWalPTB)
  const makeAfSuiPTB = scopedBuilder(overrides, Dex.AFSUI, _makeAfSuiPTB)
  const makeFlowxAmmPTB = scopedBuilder(overrides, Dex.FLOWX_AMM, _makeFlowxAmmPTB)
  const makeHASUIPTB = scopedBuilder(overrides, Dex.HASUI, _makeHASUIPTB)
  const makeMomentumPTB = scopedBuilder(overrides, Dex.MOMENTUM, _makeMomentumPTB)
  const makeFLOWXPTB = scopedBuilder(overrides, Dex.FLOWX, _makeFLOWXPTB)
  const makeMAGMAALMMPTB = scopedBuilder(overrides, Dex.MAGMA_ALMM, _makeMAGMAALMMPTB)
  const makeCetusDlmmPTB = scopedBuilder(overrides, Dex.CETUS_DLMM, _makeCetusDlmmPTB)

  if (ifPrint) {
    console.log(`tokenA: ${tokenA}, tokenB: ${tokenB}`)
  }

  const finalCoinB = txb.moveCall({
    target: '0x2::coin::zero',
    typeArguments: [tokenB]
  })

  for (let i = 0; i < allPaths.length; i++) {
    const path = allPaths[i]
    const pathCoinAmountIn = Math.floor(path.amount_in)
    const pathCoinAmountOut = path.amount_out

    if (ifPrint) {
      console.log(
        `Path Index: `,
        i,
        `Amount In: `,
        pathCoinAmountIn,
        `Expected Amount Out: `,
        pathCoinAmountOut
      )
    }

    let pathTempCoin: any = txb.splitCoins(coinIn, [pathCoinAmountIn])

    for (let j = 0; j < path.path.length; j++) {
      const route = path.path[j]
      const poolId = route.id
      const provider = route.provider
      const tempTokenA = route.from
      const tempTokenB = route.target
      const a2b = route.a2b
      const typeArguments = route.info_for_ptb.typeArguments

      let amountInPTB
      let tuborsVersion

      if (provider === 'turbos') {
        tuborsVersion = route.info_for_ptb.contractVersionId
      }

      let coinAtype: string
      let coinBtype: string

      const dexNeedsParsing = [
        Dex.CETUS,
        Dex.TURBOS,
        Dex.DEEPBOOK,
        Dex.BLUEFIN,
        Dex.MAGMA,
        Dex.MOMENTUM,
        Dex.MAGMA_ALMM,
        Dex.CETUS_DLMM
      ]

      if (dexNeedsParsing.includes(provider)) {
        ;[coinAtype, coinBtype] = parsePoolTypeArgs(route.type)
      } else {
        coinAtype = ''
        coinBtype = ''
      }

      if (ifPrint) {
        console.log(
          `Route Index: `,
          i,
          '-',
          j,
          `provider: `,
          provider,
          `from: `,
          tempTokenA,
          `to: `,
          tempTokenB
        )
      }

      amountInPTB = txb.moveCall({
        target: '0x2::coin::value',
        arguments: [pathTempCoin],
        typeArguments: [tempTokenA]
      })

      switch (provider) {
        case Dex.CETUS: {
          const [poolA, poolB] = parsePoolTypeArgs(route.type)

          const coinA = a2b
            ? pathTempCoin
            : txb.moveCall({
                target: '0x2::coin::zero',
                typeArguments: [poolA]
              })

          const coinB = a2b
            ? txb.moveCall({
                target: '0x2::coin::zero',
                typeArguments: [poolB]
              })
            : pathTempCoin

          const coinABs = await makeCETUSPTB(txb, poolId, true, coinA, coinB, amountInPTB, a2b, [
            poolA,
            poolB
          ])

          if (a2b) {
            moveCallTransferNonzero(txb, coinABs[0], userAddress, coinAtype)
            pathTempCoin = coinABs[1]
          } else {
            moveCallTransferNonzero(txb, coinABs[1], userAddress, coinBtype)
            pathTempCoin = coinABs[0]
          }
          break
        }
        case Dex.TURBOS: {
          pathTempCoin = txb.makeMoveVec({
            elements: [pathTempCoin!]
          })
          const { turbosCoinB, turbosCoinA } = await makeTurbosPTB(
            txb,
            poolId,
            true,
            pathTempCoin,
            amountInPTB,
            a2b,
            typeArguments,
            userAddress,
            tuborsVersion
          )
          if (a2b) {
            moveCallTransferNonzero(txb, turbosCoinA, userAddress, coinAtype)
          } else {
            moveCallTransferNonzero(txb, turbosCoinA, userAddress, coinBtype)
          }

          pathTempCoin = turbosCoinB
          break
        }
        case Dex.KRIYA_V2: {
          pathTempCoin = await makeKriyaV2PTB(
            txb,
            poolId,
            true,
            pathTempCoin,
            amountInPTB,
            a2b,
            typeArguments
          )
          break
        }
        case Dex.KRIYA_V3: {
          pathTempCoin = await makeKriyaV3PTB(
            txb,
            poolId,
            true,
            pathTempCoin,
            amountInPTB,
            a2b,
            typeArguments
          )
          break
        }
        case Dex.AFTERMATH: {
          const amountLimit = route.info_for_ptb.amountLimit
          pathTempCoin = await makeAftermathPTB(
            txb,
            poolId,
            pathTempCoin,
            amountLimit,
            a2b,
            typeArguments
          )
          break
        }
        case Dex.DEEPBOOK: {
          const amountLimit = route.info_for_ptb.amountLimit
          const { baseCoinOut, quoteCoinOut, deepCoinOut } = await makeDeepbookPTB(
            txb,
            poolId,
            pathTempCoin,
            amountLimit,
            a2b,
            typeArguments
          )
          if (a2b) {
            pathTempCoin = quoteCoinOut
            moveCallTransferNonzero(txb, baseCoinOut, userAddress, coinAtype)
          } else {
            pathTempCoin = baseCoinOut
            moveCallTransferNonzero(txb, quoteCoinOut, userAddress, coinBtype)
          }
          // DeepBook always returns a DEEP coin; it is zero when the fee is paid from the input.
          moveCallTransferNonzero(txb, deepCoinOut, userAddress, AggregatorConfig.deepTokenAddress)
          break
        }
        case Dex.BLUEFIN: {
          const { coinAOut, coinBOut } = await makeBluefinPTB(
            txb,
            poolId,
            pathTempCoin,
            amountInPTB,
            a2b,
            typeArguments
          )
          if (a2b) {
            moveCallTransferNonzero(txb, coinAOut, userAddress, coinAtype)
            pathTempCoin = coinBOut
          } else {
            moveCallTransferNonzero(txb, coinBOut, userAddress, coinBtype)
            pathTempCoin = coinAOut
          }
          break
        }
        case Dex.MAGMA: {
          const [poolA, poolB] = parsePoolTypeArgs(route.type)

          const coinA = a2b
            ? pathTempCoin
            : txb.moveCall({
                target: '0x2::coin::zero',
                typeArguments: [poolA]
              })

          const coinB = a2b
            ? txb.moveCall({
                target: '0x2::coin::zero',
                typeArguments: [poolB]
              })
            : pathTempCoin

          const coinABs = await makeMAGMAPTB(txb, poolId, true, coinA, coinB, amountInPTB, a2b, [
            poolA,
            poolB
          ])

          if (a2b) {
            moveCallTransferNonzero(txb, coinABs[0], userAddress, coinAtype)
            pathTempCoin = coinABs[1]
          } else {
            moveCallTransferNonzero(txb, coinABs[1], userAddress, coinBtype)
            pathTempCoin = coinABs[0]
          }
          break
        }
        case Dex.VSUI: {
          pathTempCoin = await makeVSUIPTB(txb, pathTempCoin, a2b)
          break
        }
        case Dex.HASUI: {
          pathTempCoin = await makeHASUIPTB(txb, pathTempCoin, a2b)
          break
        }
        case Dex.ALPHAFI: {
          pathTempCoin = await makeAlphafiPTB(txb, pathTempCoin, a2b)
          break
        }
        case Dex.SPRINGSUI: {
          // hop id = LiquidStakingInfo<LST>; the LST is the non-SUI side (target when minting, from when redeeming)
          const suiSide = a2b ? tempTokenA : tempTokenB
          if (normalizeStructTag(suiSide) !== SUI_TYPE)
            throw new Error(
              `springSui hop must swap SUI <-> LST (a2b = mint SUI -> LST), got ${tempTokenA} -> ${tempTokenB} with a2b=${a2b}`
            )
          pathTempCoin = await makeSpringSuiPTB(
            txb,
            pathTempCoin,
            a2b,
            poolId,
            a2b ? tempTokenB : tempTokenA
          )
          break
        }
        case Dex.HAWAL: {
          pathTempCoin = await makeHaWalPTB(txb, pathTempCoin, a2b)
          break
        }
        case Dex.AFSUI: {
          pathTempCoin = await makeAfSuiPTB(txb, pathTempCoin, a2b)
          break
        }
        case Dex.FLOWX_AMM: {
          pathTempCoin = await makeFlowxAmmPTB(txb, pathTempCoin, tempTokenA, tempTokenB)
          break
        }
        case Dex.MOMENTUM: {
          const outputCoin = await makeMomentumPTB(
            txb,
            poolId,
            pathTempCoin,
            amountInPTB,
            a2b,
            typeArguments
          )
          if (a2b) {
            moveCallTransferNonzero(txb, pathTempCoin, userAddress, coinAtype)
          } else {
            moveCallTransferNonzero(txb, pathTempCoin, userAddress, coinBtype)
          }
          pathTempCoin = outputCoin
          break
        }
        case Dex.FLOWX: {
          const deadline = Date.now() + 3 * 60 * 1000

          pathTempCoin = await makeFLOWXPTB(
            txb,
            route.fee_rate.toString(),
            pathTempCoin,
            a2b,
            0,
            deadline,
            typeArguments
          )
          break
        }
        case Dex.MAGMA_ALMM: {
          const [poolA, poolB] = parsePoolTypeArgs(route.type)

          const coinA = a2b
            ? pathTempCoin
            : txb.moveCall({
                target: '0x2::coin::zero',
                typeArguments: [poolA]
              })

          const coinB = a2b
            ? txb.moveCall({
                target: '0x2::coin::zero',
                typeArguments: [poolB]
              })
            : pathTempCoin
          const { coinAOut, coinBOut } = await makeMAGMAALMMPTB(
            txb,
            poolA,
            poolB,
            coinA,
            coinB,
            poolId,
            amountInPTB,
            a2b,
            userAddress
          )
          if (a2b) {
            moveCallTransferNonzero(txb, coinAOut, userAddress, coinAtype)
            pathTempCoin = coinBOut
          } else {
            moveCallTransferNonzero(txb, coinBOut, userAddress, coinBtype)
            pathTempCoin = coinAOut
          }
          break
        }
        case Dex.CETUS_DLMM: {
          const [poolA, poolB] = parsePoolTypeArgs(route.type)
          // The whole path coin is swapped (exact-in), so there is no leftover to return.
          pathTempCoin = await makeCetusDlmmPTB(
            txb,
            poolA,
            poolB,
            poolId,
            pathTempCoin,
            amountInPTB,
            a2b
          )
          break
        }
        default: {
          // A hop this SDK cannot build would leave the input coin in pathTempCoin and fail later
          // in mergeCoins with a type mismatch; fail here with the provider name instead.
          throw new Error(`Unsupported provider: ${provider}`)
        }
      }
    }

    txb.mergeCoins(finalCoinB, [pathTempCoin])
  }

  const remotePositiveSlippageSetting = await getRemotePositiveSlippageSetting({
    cacheTime: Date.now() + 5 * 60 * 1000, // 5 minutes
    service: swapOptions?.services?.naviOpenApi
  })

  moveCallTransferNonzero(txb, coinIn, userAddress, tokenA)
  const amountInValue = quote.from_token
    ? (Number(quote.amount_in) / Math.pow(10, quote.from_token.decimals)) *
      (quote.from_token.price ?? 0) *
      1e9
    : 1e15
  const shouldEnablePositiveSlippage =
    remotePositiveSlippageSetting && quote.is_accurate === true && amountInValue !== 0

  txb.moveCall({
    target: `${AggregatorConfig.aggregatorContract}::slippage::check_slippage_v3`,
    arguments: [
      txb.object(AggregatorConfig.slippageConfig), //slippage config address
      txb.pure.bool(shouldEnablePositiveSlippage), //true if enable positive slippage
      finalCoinB, // output coin
      txb.pure.u64(Math.floor(minAmountOut)), // negative slippage
      txb.pure.u64(Math.floor(Number(quote.amount_out))), // expected amount out, the dry run swap output coin amount
      txb.pure.u64(Math.floor(Number(quote.amount_in))), // amount in
      txb.pure.u64(Math.floor(amountInValue)), // amount in value
      txb.pure.u64(referral) // referral
    ],
    typeArguments: [tokenA, tokenB]
  })

  return finalCoinB as SingleCoinTransactionResult
}
