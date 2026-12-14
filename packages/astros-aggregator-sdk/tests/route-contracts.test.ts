import { afterEach, describe, expect, it, vi } from 'vitest'
import { Transaction } from '@mysten/sui/transactions'
import {
  OVERRIDABLE,
  originLookupFromGrpcClient,
  resolveRouteContracts,
  setRouteContractLookup,
  type OriginLookup
} from '../src/libs/Aggregator/routeContracts'
import { AggregatorConfig } from '../src/libs/Aggregator/config'
import { buildSwapWithoutServiceFee } from '../src/libs/Aggregator/buildSwapWithoutServiceFee'

const CETUS_ORIGIN = OVERRIDABLE.cetus.origins[0]
const BUILTIN = AggregatorConfig.cetusPackageId

let seq = 0
/** A fresh, well-formed package id per call, so the module-level caches never collide across tests */
function freshPackage(): string {
  seq += 1
  return `0x${seq.toString(16).padStart(4, '0')}${'ab'.repeat(30)}`
}

function cetusQuote(pkg: string) {
  return {
    routes: [{ path: [{ provider: 'cetus' }] }],
    contracts: { v: 1, items: { cetus: { package: pkg, api: 1 } } }
  }
}

afterEach(() => {
  vi.useRealTimers()
  setRouteContractLookup(undefined)
})

describe('resolveRouteContracts lineage lookup', () => {
  it('does not retry a failed lookup within the failure TTL, and retries after it', async () => {
    const pkg = freshPackage()
    const lookup = vi.fn<OriginLookup>(async () => {
      throw new Error('429')
    })
    const now = vi.spyOn(Date, 'now')
    now.mockReturnValue(1_000_000)

    const first = await resolveRouteContracts(cetusQuote(pkg), { lookup })
    expect(first.decisions).toEqual([
      { dex: 'cetus', used: 'builtin', package: BUILTIN, reason: 'lookup_failed' }
    ])
    expect(lookup).toHaveBeenCalledTimes(1)

    const second = await resolveRouteContracts(cetusQuote(pkg), { lookup })
    expect(second.decisions[0].reason).toBe('lookup_failed')
    expect(lookup).toHaveBeenCalledTimes(1)

    now.mockReturnValue(1_000_000 + 60_001)
    await resolveRouteContracts(cetusQuote(pkg), { lookup })
    expect(lookup).toHaveBeenCalledTimes(2)
    now.mockRestore()
  })

  it('aborts the underlying request when the lookup times out', async () => {
    vi.useFakeTimers()
    const pkg = freshPackage()
    let seen: AbortSignal | undefined
    const lookup: OriginLookup = (_id, signal) => {
      seen = signal
      return new Promise(() => undefined)
    }
    const pending = resolveRouteContracts(cetusQuote(pkg), { lookup })
    await vi.advanceTimersByTimeAsync(5_000)
    const { decisions, overrides } = await pending
    expect(seen?.aborted).toBe(true)
    expect(decisions[0].reason).toBe('lookup_failed')
    expect(overrides.size).toBe(0)
  })

  it('rejects a delivered package older than the built-in one', async () => {
    const pkg = freshPackage()
    const lookup: OriginLookup = async (id) => ({
      originalId: CETUS_ORIGIN,
      version: id === BUILTIN ? 18n : 16n
    })
    const { decisions, overrides } = await resolveRouteContracts(cetusQuote(pkg), { lookup })
    expect(decisions[0]).toMatchObject({ used: 'builtin', reason: 'older_than_builtin' })
    expect(overrides.size).toBe(0)
  })

  it('accepts a newer delivered package of the official lineage', async () => {
    const pkg = freshPackage()
    const lookup: OriginLookup = async (id) => ({
      originalId: CETUS_ORIGIN.toUpperCase().replace('0X', '0x'),
      version: id === BUILTIN ? 18n : 19n
    })
    const { decisions, overrides } = await resolveRouteContracts(cetusQuote(pkg), { lookup })
    expect(decisions[0]).toEqual({ dex: 'cetus', used: 'delivered', package: pkg })
    expect(overrides.get('cetus')).toEqual({ cetusPackageId: pkg })
  })

  it('still accepts lookups that return only the original id (no version check)', async () => {
    const pkg = freshPackage()
    const { overrides } = await resolveRouteContracts(cetusQuote(pkg), {
      lookup: async () => CETUS_ORIGIN
    })
    expect(overrides.get('cetus')).toEqual({ cetusPackageId: pkg })
  })

  it('rejects a foreign lineage', async () => {
    const pkg = freshPackage()
    const { decisions } = await resolveRouteContracts(cetusQuote(pkg), {
      lookup: async () => `0x${'cd'.repeat(32)}`
    })
    expect(decisions[0].reason).toBe('foreign_lineage')
  })

  it('prefers the per-call lookup over the global one', async () => {
    const pkg = freshPackage()
    const global = vi.fn<OriginLookup>(async () => CETUS_ORIGIN)
    setRouteContractLookup(global)
    const perCall = vi.fn<OriginLookup>(async () => CETUS_ORIGIN)
    await resolveRouteContracts(cetusQuote(pkg), { lookup: perCall })
    expect(perCall).toHaveBeenCalled()
    expect(global).not.toHaveBeenCalled()
  })
})

describe('originLookupFromGrpcClient', () => {
  it('passes the abort signal and returns original id and version', async () => {
    const getPackage = vi.fn(async () => ({
      response: { package: { originalId: CETUS_ORIGIN, version: 7n } }
    }))
    const lookup = originLookupFromGrpcClient({ movePackageService: { getPackage } })
    const signal = new AbortController().signal
    await expect(lookup('0x1', signal)).resolves.toEqual({ originalId: CETUS_ORIGIN, version: 7n })
    expect(getPackage).toHaveBeenCalledWith({ packageId: '0x1' }, { abort: signal })
  })

  it('throws when the package is missing', async () => {
    const lookup = originLookupFromGrpcClient({
      movePackageService: { getPackage: async () => ({ response: {} }) }
    })
    await expect(lookup('0x1')).rejects.toThrow('no package 0x1')
  })
})

describe('springSui hop', () => {
  const SSUI =
    '0x83556891f4a0f233ce7b05cfe7f957d4020492a34f5405b2cb9377d060bef4bf::spring_sui::SPRING_SUI'
  const OTHER = '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'

  function springQuote(from: string, target: string, a2b: boolean) {
    return {
      from,
      target,
      amount_in: '1000',
      amount_out: '900',
      dexList: [],
      routes: [
        {
          amount_in: '1000',
          amount_out: '900',
          path: [
            {
              id: `0x${'12'.repeat(32)}`,
              provider: 'springSui',
              from,
              target,
              a2b,
              type: '',
              info_for_ptb: { typeArguments: [] }
            }
          ]
        }
      ]
    } as any
  }

  it('rejects a hop whose non-LST side is not SUI', async () => {
    const txb = new Transaction()
    await expect(
      buildSwapWithoutServiceFee(
        '0x1',
        txb,
        txb.gas as any,
        springQuote(OTHER, SSUI, true),
        0,
        0,
        false
      )
    ).rejects.toThrow('springSui hop must swap SUI <-> LST')
  })

  it('rejects a mint hop with the redeem orientation', async () => {
    const txb = new Transaction()
    await expect(
      buildSwapWithoutServiceFee(
        '0x1',
        txb,
        txb.gas as any,
        springQuote(SSUI, '0x2::sui::SUI', true),
        0,
        0,
        false
      )
    ).rejects.toThrow('springSui hop must swap SUI <-> LST')
  })
})
