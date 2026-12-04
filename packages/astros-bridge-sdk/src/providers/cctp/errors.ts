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
