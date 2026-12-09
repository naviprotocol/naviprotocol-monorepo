import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ post: vi.fn() }))
vi.mock('../src/config', () => ({ apiInstance: api }))

const { registerPendingBurn, CCTP_PENDING_REGISTER_TIMEOUT_MS } = await import(
  '../src/providers/cctp/pending'
)

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})

describe('registerPendingBurn (code review P1-3)', () => {
  it('posts the registration with a 3 s timeout', async () => {
    api.post.mockResolvedValue({ data: {} })
    const body = { quoteId: 'q', sender: '0xabc', startBlock: 1 }
    await expect(registerPendingBurn(body)).resolves.toBe(true)
    expect(api.post).toHaveBeenCalledWith('/bridge-swap/cctp/pending', body, {
      timeout: CCTP_PENDING_REGISTER_TIMEOUT_MS
    })
    expect(CCTP_PENDING_REGISTER_TIMEOUT_MS).toBe(3000)
  })

  it('posts a hash registration as is', async () => {
    api.post.mockResolvedValue({ data: {} })
    await registerPendingBurn({ quoteId: 'q', txHash: 'SIG' })
    expect(api.post.mock.calls[0][1]).toEqual({ quoteId: 'q', txHash: 'SIG' })
  })

  it.each([
    ['network error', new Error('Network Error')],
    ['timeout', Object.assign(new Error('timeout of 3000ms exceeded'), { code: 'ECONNABORTED' })],
    ['4xx', Object.assign(new Error('400'), { response: { status: 400 } })],
    ['5xx', Object.assign(new Error('503'), { response: { status: 503 } })]
  ])('never throws on %s: returns false and warns', async (_name, error) => {
    api.post.mockRejectedValue(error)
    await expect(registerPendingBurn({ quoteId: 'q', txHash: 'SIG' })).resolves.toBe(false)
    expect(console.warn).toHaveBeenCalledWith('[astros-bridge] CCTP pending registration failed', {
      quoteId: 'q',
      txHash: 'SIG',
      error
    })
  })
})
