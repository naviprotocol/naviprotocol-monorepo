import { afterEach, describe, expect, it } from 'vitest'
import type { AxiosAdapter, AxiosResponse } from 'axios'
import { apiInstance } from '../src/config'
import {
  BRIDGE_QUOTE_CAPABILITIES,
  claim,
  getQuote,
  getSupportChains,
  getSupportTokens,
  getTransaction,
  searchSupportTokens,
  getWalletTransactions,
  reportCctpTransaction
} from '../src'

const suiToken = {
  address: '0xsui',
  chainId: 1999,
  decimals: 9,
  logoURI: '',
  name: 'Sui',
  chainName: 'Sui',
  symbol: 'SUI',
  isSuggest: true,
  isVerify: true,
  category: []
}

const usdcToken = {
  address: 'sol-usdc',
  chainId: 1,
  decimals: 6,
  logoURI: '',
  name: 'USD Coin',
  chainName: 'Solana',
  symbol: 'USDC',
  isSuggest: true,
  isVerify: true,
  category: []
}

const originalAdapter = apiInstance.defaults.adapter

function jsonResponse(config: Parameters<AxiosAdapter>[0], data: unknown): AxiosResponse {
  return {
    data,
    status: 200,
    statusText: 'OK',
    headers: {},
    config
  }
}

afterEach(() => {
  apiInstance.defaults.adapter = originalAdapter
})

describe('bridge API DTOs', () => {
  it('declares the quote types this SDK can execute', () => {
    expect(BRIDGE_QUOTE_CAPABILITIES).toEqual({ fastMctp: '1', cctp: '1' })
  })

  it('requests quotes with v2 token params and normalizes string chain ids', async () => {
    apiInstance.defaults.adapter = async (config) => {
      expect(config.url).toBe('/bridge-swap/find_routes')
      expect(config.params).toMatchObject({
        from: '0xsui',
        to: 'sol-usdc',
        fromChain: 1999,
        toChain: 1,
        amount: '1000000000',
        slippageBps: 50,
        referrerBps: 3,
        fastMctp: '1',
        cctp: '1'
      })
      // not requested → not sent (axios drops undefined params)
      expect(config.params.cctpMode).toBeUndefined()
      expect(config.params.toAddress).toBeUndefined()

      return jsonResponse(config, {
        data: {
          routes: [
            {
              provider: 'mayan',
              amount_in: '1000000000',
              amount_out: '995000',
              slippage_bps: 50,
              min_amount_out: '990000',
              from_token: {
                ...suiToken,
                chain: '1999',
                chainId: 0
              },
              to_token: {
                ...usdcToken,
                chain: '1',
                chainId: 0
              },
              total_fee: '1000',
              spend_duration: 180,
              info_for_bridge: {},
              path: []
            }
          ]
        }
      })
    }

    const result = await getQuote(suiToken, usdcToken, '1000000000', {
      slippageBps: 50,
      referrerBps: 3
    })

    expect(result.routes[0].from_token.chainId).toBe(1999)
    expect(result.routes[0].to_token.chainId).toBe(1)
  })

  it('maps transaction and wallet history status endpoints without mutating status values', async () => {
    const transaction = {
      id: '0xbridgeDigest',
      status: 'completed',
      lastUpdateAt: '2026-06-03T00:00:00.000Z',
      sourceChainId: 1999,
      destChainId: 1,
      walletSourceAddress: '0xsender',
      walletDestAddress: 'sol-recipient',
      totalFeeAmount: '1000',
      sourceToken: suiToken,
      destToken: usdcToken,
      hasSwap: false,
      bridgeProvider: 'mayan',
      bridgeStatus: 'completed',
      bridgeFromToken: {
        address: '0xsui',
        symbol: 'SUI',
        decimals: 9
      },
      bridgeToToken: {
        address: 'sol-usdc',
        symbol: 'USDC',
        decimals: 6
      },
      bridgeFromAmount: '1000000000',
      bridgeToAmount: '995000',
      bridgeStartAt: '2026-06-03T00:00:00.000Z',
      bridgeEndAt: '2026-06-03T00:03:00.000Z',
      bridgeFeeAmount: '0',
      bridgeSourceTxHash: '0xbridgeDigest',
      bridgeDestTxHash: 'sol-tx'
    }

    apiInstance.defaults.adapter = async (config) => {
      if (config.url === '/bridge-swap/transaction/0xbridgeDigest') {
        return jsonResponse(config, {
          data: {
            transaction
          }
        })
      }

      expect(config.url).toBe('/bridge-swap/transactions/list')
      expect(config.params).toMatchObject({
        address: '0xsender',
        page: 2,
        limit: 5
      })
      return jsonResponse(config, {
        data: {
          transactions: [transaction]
        }
      })
    }

    await expect(getTransaction('0xbridgeDigest')).resolves.toEqual(transaction)
    await expect(getWalletTransactions('0xsender', 2, 5)).resolves.toEqual({
      transactions: [transaction]
    })
  })

  it('passes cctpMode and toAddress through to find_routes', async () => {
    apiInstance.defaults.adapter = async (config) => {
      expect(config.params).toMatchObject({
        cctpMode: 'standard',
        toAddress: '0xrecipient',
        cctp: '1',
        fastMctp: '1'
      })
      return jsonResponse(config, { data: { routes: [] } })
    }

    await expect(
      getQuote(suiToken, usdcToken, '1', { cctpMode: 'standard', toAddress: '0xrecipient' })
    ).resolves.toEqual({ routes: [] })
  })

  it('reports a CCTP transaction', async () => {
    apiInstance.defaults.adapter = async (config) => {
      expect(config.method).toBe('post')
      expect(config.url).toBe('/bridge-swap/cctp/transactions')
      expect(JSON.parse(config.data)).toEqual({ quoteId: 'q-1', txHash: '0xabc' })
      return jsonResponse(config, { data: {} })
    }

    await expect(reportCctpTransaction('q-1', '0xabc')).resolves.toBeUndefined()
  })

  it('surfaces report failures to the caller', async () => {
    apiInstance.defaults.adapter = async () => {
      throw Object.assign(new Error('Request failed with status code 409'), {
        response: { status: 409 }
      })
    }

    await expect(reportCctpTransaction('q-1', '0xabc')).rejects.toThrow('409')
  })

  it('requests a claim and returns the transaction, encoding the hash', async () => {
    const transaction = { id: 'a/b', bridgeProvider: 'cctp' }
    apiInstance.defaults.adapter = async (config) => {
      expect(config.method).toBe('post')
      expect(config.url).toBe('/bridge-swap/transaction/a%2Fb/claim')
      return jsonResponse(config, { data: { transaction } })
    }

    await expect(claim('a/b')).resolves.toEqual(transaction)
  })

  it('lists chains and tokens with the bridge scene', async () => {
    const seen: unknown[] = []
    apiInstance.defaults.adapter = async (config) => {
      seen.push([config.url, config.params])
      if (config.url === '/chains/list') return jsonResponse(config, { data: { chains: ['c'] } })
      return jsonResponse(config, { data: { list: ['t'] } })
    }

    await expect(getSupportChains()).resolves.toEqual(['c'])
    await expect(getSupportTokens(1999)).resolves.toEqual(['t'])
    await expect(getSupportTokens(1, 2, 5)).resolves.toEqual(['t'])
    await expect(searchSupportTokens(1, 'usd')).resolves.toEqual(['t'])
    expect(seen).toEqual([
      ['/chains/list', undefined],
      ['/coins/support-token-list', { chain: 1999, page: 1, pageSize: 100, scene: 'bridge' }],
      ['/coins/support-token-list', { chain: 1, page: 2, pageSize: 5, scene: 'bridge' }],
      ['/coins/search', { chain: 1, keyword: 'usd', page: 1, pageSize: 30, scene: 'bridge' }]
    ])
  })
})
