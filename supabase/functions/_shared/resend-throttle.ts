// Pacing and retry helpers for Resend-backed Edge Functions.
// Resend's default limit is 10 requests per second (ratelimit-policy: 10;w=1).

import type { SendEmailResult } from './resend.ts'

export interface RateGateOptions {
  maxPerSecond: number
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * Returns an async `pace()` that spaces calls at maxPerSecond.
 * Concurrent callers each reserve the next slot before waiting.
 */
export function createRateGate({
  maxPerSecond,
  now = Date.now,
  sleep = defaultSleep,
}: RateGateOptions): () => Promise<void> {
  if (!Number.isFinite(maxPerSecond) || maxPerSecond <= 0) {
    throw new Error('maxPerSecond must be a positive number')
  }
  const intervalMs = Math.ceil(1000 / maxPerSecond)
  let nextSlot = 0

  return async () => {
    const current = now()
    const wait = Math.max(0, nextSlot - current)
    nextSlot = Math.max(current, nextSlot) + intervalMs
    if (wait > 0) await sleep(wait)
  }
}

/**
 * Delay before retrying a Resend call, or null when it should not be retried.
 * 429, 408, 5xx and network errors (no status) are retryable; other 4xx are permanent.
 */
export function resendRetryDelayMs(
  result: SendEmailResult,
  attempt: number,
  maxAttempts: number,
): number | null {
  if (result.ok || attempt >= maxAttempts) return null
  const status = result.status
  const retryable = status === undefined || status === 408 || status === 429 || status >= 500
  if (!retryable) return null
  if (result.retryAfterMs !== undefined) return Math.max(0, result.retryAfterMs)
  if (status === 429) return 1100 * attempt
  return 500 * 2 ** (attempt - 1)
}

export interface SendWithRetryOptions {
  maxAttempts?: number
  sleep?: (ms: number) => Promise<void>
}

/** Send one message through the shared pace gate, retrying retryable failures. */
export async function sendWithRetry(
  send: () => Promise<SendEmailResult>,
  pace: () => Promise<void>,
  options: SendWithRetryOptions = {},
): Promise<{ result: SendEmailResult; attempts: number }> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4)
  const sleep = options.sleep ?? defaultSleep
  let result: SendEmailResult = { ok: false, error: 'No attempt made' }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await pace()
    result = await send()
    if (result.ok) return { result, attempts: attempt }
    const delay = resendRetryDelayMs(result, attempt, maxAttempts)
    if (delay === null) return { result, attempts: attempt }
    await sleep(delay)
  }
  return { result, attempts: maxAttempts }
}
