/**
 * Quote Retrieval for DEX Aggregation
 *
 * This module provides functionality to retrieve swap quotes from the aggregator API.
 * It handles API communication, parameter construction, and error handling for
 * getting the best swap routes across multiple DEXes.
 *
 * @module QuoteRetrieval
 */

import axios from 'axios'
import { AggregatorConfig } from './config'
import { Quote, SwapOptions } from '../../types'

/**
 * Retrieves a swap quote between two coins using the aggregator API
 *
 * This function communicates with the aggregator API to find the best swap route
 * between two tokens. It supports various parameters including DEX selection,
 * amount specification, and API authentication.
 *
 * @param fromCoinAddress - The address of the coin to swap from
 * @param toCoinAddress - The address of the coin to swap to
 * @param amountIn - The amount of the fromCoin to swap (number, string, or bigint)
 * @param apiKey - Optional API key for authentication
 * @param swapOptions - Optional swap options including baseUrl, dexList, byAmountIn, and depth
 * @returns Promise<Quote> - A promise that resolves to a Router object containing the swap route details
 * @throws Will throw an error if the API request fails or returns no data
 */
export async function getQuoteInternal(
  fromCoinAddress: string,
  toCoinAddress: string,
  amountIn: number | string | bigint,
  apiKey?: string,
  swapOptions?: SwapOptions
): Promise<Quote> {
  // Set default swap options
  swapOptions = {
    baseUrl: undefined,
    dexList: [],
    byAmountIn: true,
    depth: 3,
    ...swapOptions
  }

  // Determine the base URL for the API request
  let baseUrl = AggregatorConfig.aggregatorBaseUrl
  if (swapOptions.baseUrl) {
    baseUrl = swapOptions.baseUrl
  }

  // Construct query parameters for the API request
  const params = new URLSearchParams({
    from: fromCoinAddress,
    target: toCoinAddress,
    amount: (typeof amountIn === 'bigint' ? Number(amountIn) : amountIn).toString(),
    by_amount_in:
      swapOptions?.byAmountIn !== undefined ? swapOptions.byAmountIn.toString() : 'true',
    depth: swapOptions?.depth !== undefined ? swapOptions.depth.toString() : '3',
    // Version 14 added the Magma v4 integrate package, 15 the Cetus v16 integrate package,
    // 16 the Cetus v17 integrate package, 17 the DeepBook v9 linkage call, and 18 DeepBook
    // swaps that pay the taker fee from the input coin instead of NAVI's sponsored DEEP, so
    // the router API can keep incompatible Cetus/DeepBook routes away from older clients once
    // the corresponding backend capability gate is enabled. 19 adds Cetus DLMM, AlphaFi (stSUI),
    // haWAL, afSUI and FlowX AMM; 20 calls Aftermath amm v5 (older clients call v2, which aborts
    // with code 40 since the 2026-11-13 PoolRegistry upgrade); 21 calls Cetus integrate v18 (CLMM v16)
    // and Cetus DLMM v11 (v10 aborts since Versioned moved to 11); 22 calls Aftermath amm v6 (v5 aborts
    // with code 63 since the PoolRegistry moved to protocol version 5 on 2026-12-02); 23 adds SpringSui
    // (Suilend LSTs: liquid_staking::mint / redeem<LST>). Gates are cumulative.
    version: '23'
  }).toString()

  // Construct dex provider string if dexList is provided
  let dexString = ''
  if (swapOptions?.dexList && swapOptions.dexList.length > 0) {
    dexString = swapOptions.dexList.map((dex) => `providers=${dex}`).join('&')
  }

  // Combine parameters and dexString for the full API request
  const fullParams = dexString ? `${params}&${dexString}` : params

  try {
    // Make the API request to fetch the swap route
    const axiosConfig = apiKey ? { headers: { 'x-navi-token': apiKey } } : {}
    const { data } = await axios.get(`${baseUrl}?${fullParams}`, axiosConfig)

    if (!data) {
      throw new Error('No data returned from the API.')
    }

    // Set the from and target properties in the returned data for consistency
    data.data.from = fromCoinAddress
    data.data.target = toCoinAddress

    return data.data as Quote
  } catch (error: any) {
    console.error(
      `Error fetching routes from ${baseUrl} with params ${JSON.stringify(params)}:`,
      error.message
    )
    throw error
  }
}
