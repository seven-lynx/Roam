/**
 * Tests the exhaustion push path end to end at the notification boundary.
 *
 * `claim_exhaustion_notifications()` inserts a `discovery_exhausted` row; the
 * database webhook hands that row to `push-notify`. These tests drive the real
 * handler for that exact row shape against the local FCM stub and assert one
 * Android `messages:send` and no transactional email, even for a user whose
 * `email_notifications` setting is true (the type is not in the email allowlist).
 */

import { assertEquals } from "@std/assert"
import {
  handlePushNotify,
  type PushNotifyAdminClient,
  type PushNotifyConfig,
} from "../push-notify/handler.ts"
import { createFcmStub } from "./fcm-stub.ts"

interface TokenRow {
  id: string
  platform: string
  token: string
}

const USER_ID = "user-123"

/** The row claim_exhaustion_notifications() writes for a pool_empty episode. */
function claimedPoolEmptyNotification() {
  return {
    type: "INSERT",
    table: "notifications",
    record: {
      id: "notification-1",
      user_id: USER_ID,
      type: "discovery_exhausted",
      title: "You have read it all",
      body: "Nothing new left in this feed. Try another category to keep exploring.",
      data: {
        reason: "pool_empty",
        scope: "pool_empty:{}",
        available_later: null,
        url: "/",
      },
    },
  }
}

function fakeAdminClient(tokens: TokenRow[]) {
  return {
    from(table: string) {
      if (table === "user_settings") {
        return {
          select: (_columns: string) => ({
            eq: (_column: string, _value: unknown) => ({
              maybeSingle: () =>
                Promise.resolve({
                  data: {
                    email_notifications: true,
                    notification_preferences: {},
                  },
                  error: null,
                }),
            }),
          }),
        }
      }
      if (table === "push_tokens") {
        return {
          select: (_columns: string) => ({
            eq: (_column: string, _value: unknown) =>
              Promise.resolve({ data: tokens, error: null }),
          }),
          delete: () => ({
            eq: () => Promise.resolve({ error: null }),
          }),
        }
      }
      throw new Error(`unexpected table queried: ${table}`)
    },
    auth: {
      admin: {
        getUserById: () => {
          throw new Error("email branch must not run for discovery_exhausted")
        },
      },
    },
  }
}

async function serviceAccountJson(tokenUri: string): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey))
  const base64 = btoa(String.fromCharCode(...der))
  const key = base64.match(/.{1,64}/g)!.join("\n")
  return JSON.stringify({
    client_email: "stub@roam.test",
    private_key: `-----BEGIN PRIVATE KEY-----\n${key}\n-----END PRIVATE KEY-----\n`,
    token_uri: tokenUri,
  })
}

Deno.test("push-notify: an exhaustion claim sends exactly one Android push and no email", async () => {
  const stub = createFcmStub()
  const emails: unknown[] = []
  const tokens: TokenRow[] = [
    { id: "token-1", platform: "android", token: "fcm-device-token-1" },
  ]
  const config: PushNotifyConfig = {
    supabaseUrl: "https://roam.supabase.test",
    adminClient: fakeAdminClient(tokens) as unknown as PushNotifyAdminClient,
    fcmServiceAccount: await serviceAccountJson(`${stub.baseUrl}/token`),
    fcmProjectId: "roam-test",
    fcmBaseUrl: stub.baseUrl,
    fetchImpl: stub.fetchImpl,
    sendEmail: (input) => {
      emails.push(input)
      return Promise.resolve({ ok: true })
    },
  }

  const request = new Request("https://roam.supabase.test/functions/v1/push-notify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(claimedPoolEmptyNotification()),
  })
  const response = await handlePushNotify(request, config)
  const result = await response.json()

  assertEquals(response.status, 200)
  assertEquals(result.sent, 1)
  assertEquals(result.failed, 0)
  assertEquals(result.total, 1)
  assertEquals(result.emailSent, false)
  assertEquals(result.emailError, undefined)

  assertEquals(stub.tokenRequests.length, 1)
  const assertion = stub.tokenRequests[0].assertion ?? ""
  assertEquals(assertion.split(".").length, 3)
  assertEquals(stub.sends.length, 1)

  const send = stub.sends[0]
  assertEquals(send.url, `${stub.baseUrl}/v1/projects/roam-test/messages:send`)
  assertEquals(send.authorization, "Bearer stub-access-token")
  const message = send.body.message as {
    token: string
    notification: { title: string; body: string }
    data: Record<string, string>
  }
  assertEquals(message.token, "fcm-device-token-1")
  assertEquals(message.notification.title, "You have read it all")
  assertEquals(
    message.notification.body,
    "Nothing new left in this feed. Try another category to keep exploring.",
  )
  assertEquals(message.data, { type: "discovery_exhausted", url: "/" })
  assertEquals(emails.length, 0)
})
