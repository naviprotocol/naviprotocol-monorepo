/**
 * Account Capability Management for Lending Protocol
 *
 * This module provides functionality to create account capabilities for the lending protocol.
 * Account capabilities are required to interact with lending pools and manage positions.
 */

import { getConfig, DEFAULT_CACHE_TIME } from './config'
import type { CacheOption, EnvOption, SuiClientOption } from './types'
import { Transaction, TransactionResult } from '@mysten/sui/transactions'
import { bcs } from '@mysten/sui/bcs'
import { devInspectTransaction, parseTxValue, suiClient, withCache, withSingleton } from './utils'

/**
 * Create an account capability transaction in the PTB (Programmable Transaction Block)
 *
 * This function creates a new account capability for the lending protocol.
 * Account capabilities are required to perform lending operations such as
 * borrowing, repaying, and managing collateral positions.
 *
 * @param tx - The transaction block to add the account creation operation to
 * @param options - Optional environment configuration options
 * @returns The transaction call result for creating an account capability
 */
export async function createAccountCapPTB(tx: Transaction, options?: Partial<EnvOption>) {
  const config = await getConfig({
    cacheTime: DEFAULT_CACHE_TIME,
    ...options
  })
  return tx.moveCall({
    target: `${config.package}::lending::create_account`,
    arguments: []
  })
}

export async function getAccountCapOwnerPTB(
  tx: Transaction,
  accountCap: TransactionResult,
  options?: Partial<EnvOption>
) {
  const config = await getConfig({
    cacheTime: DEFAULT_CACHE_TIME,
    ...options
  })
  return tx.moveCall({
    target: `${config.package}::account::account_owner`,
    arguments: [accountCap]
  })
}

/**
 * Multiply Registry: maps a wallet to the lending AccountCaps it opened Multiply positions with.
 * Only deployed on mainnet prod.
 */
export const MULTIPLY_CAP_REGISTRY = Object.freeze({
  packageId: '0xe98ff1aab2414aa2e60d0561284d011b3c486d47313b51700a2691ad4d37b162',
  objectId: '0x1fb36a5acfcb96b75f0be8869fd6acebbe7586e3e271b81ae4cdcb8ae4ebdd39'
})

/**
 * Get the AccountCaps a wallet registered for Multiply, retired strategies included.
 *
 * Each Cap holds its own lending account (its `owner` field equals its object id), so its
 * rewards accrue to the Cap's address rather than to the wallet.
 *
 * @returns AccountCap object ids; empty off prod, where there is no Multiply Registry
 */
export const getUserMultiplyCaps = withCache(
  withSingleton(
    async (
      address: string,
      options?: Partial<SuiClientOption & EnvOption & CacheOption>
    ): Promise<string[]> => {
      if ((options?.env ?? 'prod') !== 'prod') return []
      const tx = new Transaction()
      tx.moveCall({
        target: `${MULTIPLY_CAP_REGISTRY.packageId}::multiply_registry::find_user_mul_account_caps`,
        arguments: [tx.object(MULTIPLY_CAP_REGISTRY.objectId), tx.pure.address(address)]
      })
      const result: any = await devInspectTransaction(options?.client ?? suiClient, {
        transactionBlock: tx,
        sender: address
      })
      // Returns (strategy ids, strategy versions, Cap addresses).
      const caps = result?.results?.[0]?.returnValues?.[2]?.[0]
      if (!caps) throw new Error('Unable to read the Multiply Registry')
      return bcs.vector(bcs.Address).parse(Uint8Array.from(caps))
    }
  )
)
