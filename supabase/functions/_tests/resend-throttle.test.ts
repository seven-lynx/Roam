import { assertEquals } from "@std/assert"
import { retryAfterMsFromHeaders } from "../_shared/resend.ts"
import { createRateGate, resendRetryDelayMs, sendWithRetry } from "../_shared/resend-throttle.ts"

const noWait = () => Promise.resolve()

Deno.test('Resend rate gate spaces calls below the 10/s limit', async () => {
  let now = 0
  const starts: number[] = []
  const gate = createRateGate({
    maxPerSecond: 8,
    now: () => now,
    sleep: (ms) => { now += ms; return noWait() },
  })

  for (let i = 0; i < 9; i++) {
    await gate()
    starts.push(now)
  }

  assertEquals(starts, [0, 125, 250, 375, 500, 625, 750, 875, 1000])
})

Deno.test('Resend retry hints parse seconds, reset headers and absence', () => {
  assertEquals(retryAfterMsFromHeaders(new Headers({ 'retry-after': '2' })), 2000)
  assertEquals(retryAfterMsFromHeaders(new Headers({ 'ratelimit-reset': '1' })), 1000)
  assertEquals(retryAfterMsFromHeaders(new Headers()), undefined)
})

Deno.test('resendRetryDelayMs retries 429, 5xx and network failures only', () => {
  assertEquals(resendRetryDelayMs({ ok: false, status: 400, error: 'bad' }, 1, 4), null)
  assertEquals(resendRetryDelayMs({ ok: false, status: 422, error: 'bad' }, 1, 4), null)
  assertEquals(resendRetryDelayMs({ ok: false, status: 429, error: 'limit', retryAfterMs: 1200 }, 1, 4), 1200)
  assertEquals(resendRetryDelayMs({ ok: false, status: 429, error: 'limit' }, 2, 4), 2200)
  assertEquals(resendRetryDelayMs({ ok: false, status: 500, error: 'down' }, 1, 4), 500)
  assertEquals(resendRetryDelayMs({ ok: false, status: 500, error: 'down' }, 2, 4), 1000)
  assertEquals(resendRetryDelayMs({ ok: false, error: 'network' }, 1, 4), 500)
  assertEquals(resendRetryDelayMs({ ok: false, status: 503, error: 'down' }, 4, 4), null)
  assertEquals(resendRetryDelayMs({ ok: true, status: 200 }, 1, 4), null)
})

Deno.test('sendWithRetry paces and retries a 429 after the requested wait', async () => {
  let now = 0
  const sleeps: number[] = []
  let calls = 0
  const pace = createRateGate({
    maxPerSecond: 8,
    now: () => now,
    sleep: (ms) => { now += ms; return noWait() },
  })

  const { result, attempts } = await sendWithRetry(
    () => {
      calls++
      return Promise.resolve(calls === 1
        ? { ok: false, status: 429, error: 'Too many requests', retryAfterMs: 1200 }
        : { ok: true, status: 200 })
    },
    pace,
    {
      maxAttempts: 4,
      sleep: (ms) => {
        sleeps.push(ms)
        now += ms
        return noWait()
      },
    },
  )

  assertEquals(calls, 2)
  assertEquals(attempts, 2)
  assertEquals(result.ok, true)
  assertEquals(sleeps, [1200])
})

Deno.test('sendWithRetry does not retry a permanent 4xx', async () => {
  let calls = 0
  const sleeps: number[] = []
  const { result, attempts } = await sendWithRetry(
    () => {
      calls++
      return Promise.resolve({ ok: false, status: 422, error: 'validation' })
    },
    noWait,
    {
      maxAttempts: 4,
      sleep: (ms) => { sleeps.push(ms); return noWait() },
    },
  )

  assertEquals(calls, 1)
  assertEquals(attempts, 1)
  assertEquals(result.ok, false)
  assertEquals(sleeps, [])
})
