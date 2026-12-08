/**
 * Error for a burn that was broadcast but could not be confirmed (wait failed or reverted).
 * It carries the hash so the provider can still report it: a burn that did land must be
 * tracked (transfers into Sui are only claimed once reported), and reporting one that
 * reverted is harmless — the bridge API never sees a Circle message for it.
 */
export function burnUnconfirmedError(txHash: string, cause: unknown): Error {
  const message = (cause as Error)?.message ?? String(cause)
  return Object.assign(new Error(`CCTP burn ${txHash} was sent but not confirmed: ${message}`), {
    code: 'CCTP_BURN_UNCONFIRMED',
    txHash,
    cause
  })
}

export function getUnconfirmedBurnHash(error: unknown): string | undefined {
  const e = error as { code?: unknown; txHash?: unknown } | null | undefined
  return e?.code === 'CCTP_BURN_UNCONFIRMED' && typeof e.txHash === 'string' ? e.txHash : undefined
}

/** Mined and reverted: nothing was burned, so this is a plain failure the user can retry */
export function revertedError(hash: string, cause?: unknown): Error {
  return Object.assign(new Error(`CCTP burn ${hash} reverted`), {
    code: 'CCTP_BURN_REVERTED',
    ...(cause === undefined ? {} : { cause })
  })
}

/**
 * Solana: the blockhash expired and the cluster has no record of the signature, so the
 * transaction can never land. Nothing was burned; the user can retry.
 */
export function expiredError(signature: string, cause?: unknown): Error {
  return Object.assign(new Error(`CCTP burn ${signature} expired before it landed`), {
    code: 'CCTP_BURN_EXPIRED',
    ...(cause === undefined ? {} : { cause })
  })
}
