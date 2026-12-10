import { Transaction } from '@mysten/sui/transactions'
import { AggregatorConfig } from '../config'

const OBJECT_ID_RE = /^0x[0-9a-fA-F]{1,64}$/

/**
 * SpringSui (Suilend liquid staking: sSUI, xSUI, lofiSUI, ...): calls liquid_staking::mint / redeem on
 * execution package v10 with the whole input coin. a2b = SUI -> LST (mint), b2a = LST -> SUI (redeem).
 *
 * Unlike AlphaFi there are many LSTs, each with its own LiquidStakingInfo<LST> shared object, so the
 * object and the type argument come from the route hop: `infoId` is the hop's pool id (the
 * LiquidStakingInfo) and `lstType` is the non-SUI side of the hop. The type checker rejects an object
 * whose LST type does not match, and the end-of-transaction slippage check covers the amount.
 */
export async function makeSpringSuiPTB(
  txb: Transaction,
  pathTempCoin: any,
  a2b: boolean,
  infoId: string,
  lstType: string
) {
  if (!OBJECT_ID_RE.test(infoId))
    throw new Error(`springSui: invalid LiquidStakingInfo id ${infoId}`)
  const info = txb.object(infoId)
  const system = txb.object('0x5')
  if (a2b) {
    const [out] = txb.moveCall({
      target: `${AggregatorConfig.springSuiPackageId}::liquid_staking::mint`,
      typeArguments: [lstType],
      arguments: [info, system, pathTempCoin]
    })
    return out
  }
  const [out] = txb.moveCall({
    target: `${AggregatorConfig.springSuiPackageId}::liquid_staking::redeem`,
    typeArguments: [lstType],
    arguments: [info, pathTempCoin, system]
  })
  return out
}
