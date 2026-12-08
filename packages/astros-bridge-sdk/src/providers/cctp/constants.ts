/**
 * Circle CCTP v2 constants used by the SDK (ENG-5775 / ENG-5781).
 *
 * Sui package addresses are not hard-coded: they come from `info_for_bridge.suiPackages`,
 * which the bridge API keeps up to date across Circle package upgrades.
 */

export type CctpChainKind = 'evm' | 'solana' | 'sui'

export type CctpChain = {
  /** Chain id used by the bridge API */
  chainId: number
  /** Circle CCTP domain */
  domain: number
  kind: CctpChainKind
  /** Native USDC: ERC-20 address, SPL mint or Sui coin type */
  usdc: string
}

export const CCTP_CHAINS: readonly CctpChain[] = [
  { chainId: 1, domain: 0, kind: 'evm', usdc: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
  { chainId: 43114, domain: 1, kind: 'evm', usdc: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E' },
  { chainId: 42161, domain: 3, kind: 'evm', usdc: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831' },
  { chainId: 0, domain: 5, kind: 'solana', usdc: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { chainId: 8453, domain: 6, kind: 'evm', usdc: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913' },
  { chainId: 137, domain: 7, kind: 'evm', usdc: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359' },
  {
    chainId: 1999,
    domain: 8,
    kind: 'sui',
    usdc: '0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC'
  }
]

export function getCctpChain(chainId: number): CctpChain | undefined {
  return CCTP_CHAINS.find((chain) => chain.chainId === Number(chainId))
}

/** TokenMessengerV2 proxy, same address on every supported EVM chain */
export const EVM_TOKEN_MESSENGER_V2 = '0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d'

export const SOLANA_PROGRAMS = {
  messageTransmitterV2: 'CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC',
  tokenMessengerMinterV2: 'CCTPV2vPZJS2u2BBsUoscuikbYjnpFmbFsvVuJdgUMQe',
  splToken: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  associatedToken: 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
} as const

export const CCTP_MIN_FINALITY_THRESHOLDS = { fast: 1000, standard: 2000 } as const

export const ZERO_BYTES32 = `0x${'0'.repeat(64)}`

/** A quote older than this is refused (fees and Fast allowance move) */
export const CCTP_QUOTE_MAX_AGE_MS = 5 * 60 * 1000

/** Delays between report retries */
export const CCTP_REPORT_RETRY_DELAYS_MS = [1000, 2000, 4000] as const

/**
 * Original (first published) Sui StablecoinHandler package. Only used in the `handler::Auth`
 * type argument: a Move type is identified by the package that first defined it, so upgrades
 * never change it. Call targets use the current packages from `info_for_bridge.suiPackages`.
 */
export const SUI_STABLECOIN_HANDLER_ORIGINAL =
  '0x185ed207c4d64fc594882ab927f9f3c6ff957aad03df8a731ba64378faeeb2bf'
