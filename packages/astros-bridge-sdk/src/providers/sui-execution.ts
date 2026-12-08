/**
 * Sui source-chain execution helpers shared by the Mayan and CCTP providers.
 * Moved from mayan.ts unchanged.
 */

export type SuiExecutionResponse = {
  $kind?: 'Transaction' | 'FailedTransaction'
  digest?: string
  Transaction?: {
    digest: string
    effects?: null | {
      status?: {
        success?: boolean
        status?: string
        error?: unknown
      }
    }
    status?: {
      success: boolean
      error?: unknown
    }
  }
  FailedTransaction?: {
    digest: string
    effects?: null | {
      status?: {
        success?: boolean
        status?: string
        error?: unknown
      }
    }
    status?: {
      success: boolean
      error?: unknown
    }
  }
  status?: {
    success?: boolean
    status?: string
    error?: unknown
  }
}

export type SuiBridgeExecutionClient = {
  executeTransaction(options: any): Promise<SuiExecutionResponse>
  waitForTransaction(options: any): Promise<SuiExecutionResponse | undefined>
}

export function getSuiExecutionTransaction(resp: SuiExecutionResponse) {
  return resp.Transaction ?? resp.FailedTransaction ?? (resp.digest ? resp : undefined)
}

export function assertSuiExecutionSuccess(resp: SuiExecutionResponse) {
  const transaction = getSuiExecutionTransaction(resp)
  if (!transaction?.digest) {
    throw new Error('Sui bridge source transaction did not return a digest')
  }

  const statusSource = transaction as {
    status?: {
      success?: boolean
      status?: string
      error?: unknown
    }
    effects?: null | {
      status?: {
        success?: boolean
        status?: string
        error?: unknown
      }
    }
  }
  const status = statusSource.status ?? statusSource.effects?.status
  const failed =
    resp.$kind === 'FailedTransaction' || status?.success === false || status?.status === 'failure'
  if (failed) {
    throw new Error(
      `Sui bridge source transaction failed: ${String(status?.error ?? 'unknown status')}`
    )
  }
}

export function getSuiExecutionDigest(resp: SuiExecutionResponse) {
  const digest = getSuiExecutionTransaction(resp)?.digest
  if (!digest) {
    throw new Error('Sui bridge source transaction did not return a digest')
  }
  return digest
}

export function assertSuiWaitResult(
  resp: SuiExecutionResponse | undefined
): asserts resp is SuiExecutionResponse {
  if (!resp) {
    throw new Error('Sui bridge source transaction wait did not return final transaction effects')
  }
}

export function assertSuiBuildClient(
  client: unknown,
  label = 'Sui bridge build client'
): asserts client is {
  core: {
    getMoveFunction(options: any): Promise<any>
    getObjects(options: any): Promise<any>
    getBalance(options: any): Promise<any>
    listCoins(options: any): Promise<any>
    getObject(options: any): Promise<any>
    getCurrentSystemState(options?: any): Promise<any>
    getChainIdentifier(options?: any): Promise<any>
    simulateTransaction(options: any): Promise<any>
  }
} {
  const provider = client as {
    core?: Record<string, unknown>
  }
  const missing: string[] = []

  if (!provider?.core || typeof provider.core !== 'object') {
    missing.push('core')
  } else {
    for (const method of [
      'getMoveFunction',
      'getObjects',
      'getBalance',
      'listCoins',
      'getObject',
      'getCurrentSystemState',
      'getChainIdentifier',
      'simulateTransaction'
    ] as const) {
      if (typeof provider.core[method] !== 'function') {
        missing.push(`core.${method}`)
      }
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `${label} must implement the Sui SDK v2 Core API required by Transaction.build: missing ${missing.join(', ')}`
    )
  }
}

export function assertSuiBridgeProvider(client: unknown): asserts client is {
  core: {
    getMoveFunction(options: any): Promise<any>
    getObjects(options: any): Promise<any>
    getBalance(options: any): Promise<any>
    listCoins(options: any): Promise<any>
    getObject(options: any): Promise<any>
    getCurrentSystemState(options?: any): Promise<any>
    getChainIdentifier(options?: any): Promise<any>
    simulateTransaction(options: any): Promise<any>
    executeTransaction?(options: any): Promise<any>
    waitForTransaction?(options: any): Promise<any>
  }
  executeTransaction?(options: any): Promise<any>
  waitForTransaction?(options: any): Promise<any>
} {
  assertSuiBuildClient(client, 'Sui bridge provider')
  getSuiBridgeExecutionClient(client)
}

export function getSuiBridgeExecutionClient(client: unknown): SuiBridgeExecutionClient {
  const provider = client as {
    executeTransaction?: unknown
    waitForTransaction?: unknown
    core?: {
      executeTransaction?: unknown
      waitForTransaction?: unknown
    }
  }

  const executeTransaction =
    typeof provider?.executeTransaction === 'function'
      ? provider.executeTransaction.bind(provider)
      : typeof provider?.core?.executeTransaction === 'function'
        ? provider.core.executeTransaction.bind(provider.core)
        : undefined
  const waitForTransaction =
    typeof provider?.waitForTransaction === 'function'
      ? provider.waitForTransaction.bind(provider)
      : typeof provider?.core?.waitForTransaction === 'function'
        ? provider.core.waitForTransaction.bind(provider.core)
        : undefined

  const missing: string[] = []
  if (!executeTransaction) {
    missing.push('executeTransaction')
  }
  if (!waitForTransaction) {
    missing.push('waitForTransaction')
  }

  if (missing.length > 0) {
    throw new Error(
      `Sui bridge provider must implement Sui SDK v2 Core API and execution methods: missing ${missing.join(', ')}`
    )
  }

  return {
    executeTransaction,
    waitForTransaction
  }
}
