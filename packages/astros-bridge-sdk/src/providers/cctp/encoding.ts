/**
 * Address ↔ bytes32 helpers for CCTP messages.
 * For a Solana destination the mint recipient is the owner's USDC associated token account.
 */
import { PublicKey } from '@solana/web3.js'
import { normalizeStructTag, normalizeSuiAddress } from '@mysten/sui/utils'
import { CctpChain, CctpChainKind, SOLANA_PROGRAMS, getCctpChain } from './constants'

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/
const SUI_ADDRESS_RE = /^0x[0-9a-fA-F]{1,64}$/
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/

export function isBytes32Hex(value: unknown): value is string {
  return typeof value === 'string' && BYTES32_RE.test(value)
}

export function bytes32Equals(a: string, b: string): boolean {
  return isBytes32Hex(a) && isBytes32Hex(b) && a.toLowerCase() === b.toLowerCase()
}

function invalid(kind: CctpChainKind, address: unknown): Error {
  return new Error(`Invalid ${kind} address: ${String(address)}`)
}

export function evmAddressToBytes32(address: string): string {
  if (typeof address !== 'string' || !EVM_ADDRESS_RE.test(address)) throw invalid('evm', address)
  return `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`
}

export function suiAddressToBytes32(address: string): string {
  if (typeof address !== 'string' || !SUI_ADDRESS_RE.test(address)) throw invalid('sui', address)
  return normalizeSuiAddress(address).toLowerCase()
}

function toPublicKey(address: string): PublicKey {
  let key: PublicKey
  try {
    key = new PublicKey(address)
  } catch {
    throw invalid('solana', address)
  }
  // PublicKey accepts some non-base58 inputs (e.g. numbers); only canonical base58 round-trips
  if (typeof address !== 'string' || key.toBase58() !== address) throw invalid('solana', address)
  return key
}

export function solanaPublicKeyToBytes32(address: string): string {
  // No Buffer: the SDK also runs in browsers
  const bytes = toPublicKey(address).toBytes()
  return `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** The owner's USDC associated token account (owner may be off-curve, e.g. a PDA) */
export function getSolanaUsdcAta(owner: string): string {
  const usdcMint = (getCctpChain(0) as CctpChain).usdc
  const [ata] = PublicKey.findProgramAddressSync(
    [
      toPublicKey(owner).toBytes(),
      new PublicKey(SOLANA_PROGRAMS.splToken).toBytes(),
      new PublicKey(usdcMint).toBytes()
    ],
    new PublicKey(SOLANA_PROGRAMS.associatedToken)
  )
  return ata.toBase58()
}

/** The mint recipient a quote must carry for `recipient` on a destination of `kind` */
export function expectedMintRecipient(kind: CctpChainKind, recipient: string): string {
  switch (kind) {
    case 'evm':
      return evmAddressToBytes32(recipient)
    case 'sui':
      return suiAddressToBytes32(recipient)
    case 'solana':
      return solanaPublicKeyToBytes32(getSolanaUsdcAta(recipient))
    default:
      throw new Error(`Unsupported chain kind: ${String(kind)}`)
  }
}

/** Whether `address` is the native USDC of `chain` */
export function isChainUsdc(chain: CctpChain, address: string): boolean {
  if (typeof address !== 'string' || address === '') return false
  switch (chain.kind) {
    case 'evm':
      return address.toLowerCase() === chain.usdc.toLowerCase()
    case 'solana':
      return address === chain.usdc
    case 'sui':
      try {
        return normalizeStructTag(address) === normalizeStructTag(chain.usdc)
      } catch {
        return false
      }
    default:
      return false
  }
}
