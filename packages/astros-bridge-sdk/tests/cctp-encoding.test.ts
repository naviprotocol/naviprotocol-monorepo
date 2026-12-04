import { describe, expect, it } from 'vitest'
import { getCctpChain, CCTP_CHAINS, ZERO_BYTES32 } from '../src/providers/cctp/constants'
import {
  bytes32Equals,
  evmAddressToBytes32,
  expectedMintRecipient,
  getSolanaUsdcAta,
  isBytes32Hex,
  isChainUsdc,
  solanaPublicKeyToBytes32,
  suiAddressToBytes32
} from '../src/providers/cctp/encoding'

// Mainnet owners and their USDC ATAs (same fixtures as the bridge API tests)
const SOL_OWNER = '5d5pwhs2RMHFLJ2e8ZBpxFqB33jCDn5h3w1jvhqqehjV'
const SOL_OWNER_ATA = '4ctiVRAhfE9cpDw8UJogzYKccjUD1qgxahVs4kvhjsJ4'
const SOL_OFFCURVE_OWNER = 'EHcege7dok1iYs7SxL2XzDPvhg6XzMVcx2V5SkMUurJP'
const SOL_OFFCURVE_ATA = '34WpFzQ1WE2nDLLEKJuvCXxapL7ak6CigJS8Ks5NDo5K'

describe('cctp constants', () => {
  it('maps chain ids to Circle domains', () => {
    expect(CCTP_CHAINS.map((c) => [c.chainId, c.domain])).toEqual([
      [1, 0],
      [43114, 1],
      [42161, 3],
      [0, 5],
      [8453, 6],
      [137, 7],
      [1999, 8]
    ])
    expect(getCctpChain(8453)?.kind).toBe('evm')
    expect(getCctpChain('1999' as unknown as number)?.kind).toBe('sui')
    expect(getCctpChain(56)).toBeUndefined()
  })
})

describe('evmAddressToBytes32', () => {
  it('left-pads and lowercases', () => {
    expect(evmAddressToBytes32('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913')).toBe(
      '0x000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    )
  })

  it.each([
    '833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA0291',
    '0xZ33589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
    '',
    undefined
  ])('rejects %p', (address) => {
    expect(() => evmAddressToBytes32(address as string)).toThrow('Invalid evm address')
  })
})

describe('suiAddressToBytes32', () => {
  it('pads short addresses and lowercases', () => {
    expect(suiAddressToBytes32('0x2')).toBe(`0x${'0'.repeat(63)}2`)
    expect(suiAddressToBytes32(`0x${'aB'.repeat(32)}`)).toBe(`0x${'ab'.repeat(32)}`)
  })

  it.each(['2', '0x', '0xgg', `0x${'1'.repeat(65)}`, undefined])('rejects %p', (address) => {
    expect(() => suiAddressToBytes32(address as string)).toThrow('Invalid sui address')
  })
})

describe('solana', () => {
  it('encodes a public key', () => {
    expect(solanaPublicKeyToBytes32('11111111111111111111111111111111')).toBe(ZERO_BYTES32)
    expect(solanaPublicKeyToBytes32(SOL_OWNER)).toMatch(/^0x[0-9a-f]{64}$/)
  })

  it.each(['0OIl', 'bad', '', '2', undefined, 123])('rejects %p', (address) => {
    expect(() => solanaPublicKeyToBytes32(address as string)).toThrow('Invalid solana address')
  })

  it('derives mainnet USDC ATAs, including for off-curve owners', () => {
    expect(getSolanaUsdcAta(SOL_OWNER)).toBe(SOL_OWNER_ATA)
    expect(getSolanaUsdcAta(SOL_OFFCURVE_OWNER)).toBe(SOL_OFFCURVE_ATA)
    expect(() => getSolanaUsdcAta('bad')).toThrow('Invalid solana address')
  })
})

describe('expectedMintRecipient', () => {
  it('uses the address itself on EVM and Sui, the USDC ATA on Solana', () => {
    expect(expectedMintRecipient('evm', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913')).toBe(
      '0x000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    )
    expect(expectedMintRecipient('sui', '0x2')).toBe(`0x${'0'.repeat(63)}2`)
    expect(expectedMintRecipient('solana', SOL_OWNER)).toBe(solanaPublicKeyToBytes32(SOL_OWNER_ATA))
  })

  it('throws on an address of another chain or an unknown kind', () => {
    expect(() => expectedMintRecipient('evm', SOL_OWNER)).toThrow()
    expect(() => expectedMintRecipient('solana', '0x2')).toThrow()
    expect(() => expectedMintRecipient('cosmos' as 'evm', 'x')).toThrow('Unsupported chain kind')
  })
})

describe('bytes32 helpers', () => {
  const a = `0x${'ab'.repeat(32)}`
  it('isBytes32Hex / bytes32Equals', () => {
    expect(isBytes32Hex(a)).toBe(true)
    expect(isBytes32Hex(a.slice(0, -2))).toBe(false)
    expect(isBytes32Hex(1)).toBe(false)
    expect(bytes32Equals(a, `0x${'AB'.repeat(32)}`)).toBe(true)
    expect(bytes32Equals(a, ZERO_BYTES32)).toBe(false)
    expect(bytes32Equals('0x1', '0x1')).toBe(false)
  })
})

describe('isChainUsdc', () => {
  const chain = (id: number) => getCctpChain(id)!

  it('matches EVM case-insensitively, Solana exactly, Sui by normalized type', () => {
    expect(isChainUsdc(chain(8453), '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913')).toBe(true)
    expect(isChainUsdc(chain(8453), '0x4200000000000000000000000000000000000006')).toBe(false)
    expect(isChainUsdc(chain(0), 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')).toBe(true)
    expect(isChainUsdc(chain(0), 'epjfwdd5aufqssqem2qn1xzybapc8g4wegGkZwyTDt1v')).toBe(false)
    expect(
      isChainUsdc(
        chain(1999),
        '0xDBA34672E30CB065B1F93E3AB55318768FD6FEF66C15942C9F7CB846E2F900E7::usdc::USDC'
      )
    ).toBe(true)
    expect(isChainUsdc(chain(1999), '0x2::sui::SUI')).toBe(false)
    expect(isChainUsdc(chain(1999), 'not a type')).toBe(false)
  })

  it('rejects empty input and unknown kinds', () => {
    expect(isChainUsdc(chain(1), '')).toBe(false)
    expect(isChainUsdc(chain(1), undefined as unknown as string)).toBe(false)
    expect(isChainUsdc({ ...chain(1), kind: 'cosmos' as 'evm' }, chain(1).usdc)).toBe(false)
  })
})
