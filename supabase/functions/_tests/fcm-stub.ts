// An in-process FCM stub for the edge-function tests.
//
// CI runs `deno test` without `--allow-net`, so the stub intercepts the fetch seam
// that `push-notify/handler.ts` takes instead of binding a socket. It answers the
// two endpoints push-notify calls:
//   * the service account's `token_uri` (OAuth2 JWT-bearer exchange)
//   * `<fcmBaseUrl>/v1/projects/<projectId>/messages:send`
// and records every request so a test can assert exactly how many messages were sent.

export interface FcmTokenRequest {
  url: string
  assertion: string | null
}

export interface FcmSendRequest {
  url: string
  authorization: string | null
  body: Record<string, unknown>
}

export interface FcmStub {
  baseUrl: string
  fetchImpl: typeof fetch
  tokenRequests: FcmTokenRequest[]
  sends: FcmSendRequest[]
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function formValue(body: string, name: string): string | null {
  return new URLSearchParams(body).get(name)
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

export function createFcmStub(): FcmStub {
  const baseUrl = 'https://fcm.stub.test'
  const tokenRequests: FcmTokenRequest[] = []
  const sends: FcmSendRequest[] = []

  const fetchImpl = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = requestUrl(input)
    const headers = new Headers(init?.headers)
    const bodyText = typeof init?.body === 'string' ? init.body : ''

    if (url === `${baseUrl}/token`) {
      tokenRequests.push({ url, assertion: formValue(bodyText, 'assertion') })
      return Promise.resolve(jsonResponse({
        access_token: 'stub-access-token',
        expires_in: 3600,
        token_type: 'Bearer',
      }))
    }

    if (url.startsWith(`${baseUrl}/v1/projects/`) && url.endsWith('/messages:send')) {
      sends.push({
        url,
        authorization: headers.get('Authorization'),
        body: bodyText === '' ? {} : JSON.parse(bodyText) as Record<string, unknown>,
      })
      return Promise.resolve(jsonResponse({ name: 'projects/roam-test/messages/stub-1' }))
    }

    return Promise.reject(new Error(`FCM stub received an unexpected request: ${url}`))
  }) as typeof fetch

  return { baseUrl, fetchImpl, tokenRequests, sends }
}
