// POST /functions/v1/push-notify
// Called by Supabase Database Webhook when a row is inserted into the
// notifications table. Sends push messages via FCM (Android) and Web Push.
//
// The request handler lives in handler.ts so the edge-function tests can import
// it without starting a server or reading env. This file is the only place that
// reads env and the only place that registers Deno.serve.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import {
  handlePushNotify,
  type PushNotifyAdminClient,
  type PushNotifyConfig,
} from './handler.ts'

function configFromEnv(): PushNotifyConfig {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  return {
    supabaseUrl,
    adminClient: createClient(supabaseUrl, serviceRoleKey) as unknown as PushNotifyAdminClient,
    fcmServiceAccount: Deno.env.get('FCM_SERVICE_ACCOUNT_JSON'),
    fcmProjectId: Deno.env.get('FCM_PROJECT_ID'),
    vapidPublicKey: Deno.env.get('VAPID_PUBLIC_KEY'),
    vapidPrivateKey: Deno.env.get('VAPID_PRIVATE_KEY'),
    sentryDsn: Deno.env.get('SENTRY_DSN'),
    sentryRelease: Deno.env.get('SENTRY_RELEASE') || 'push-notify',
    environment: Deno.env.get('SUPABASE_ENV') ?? 'production',
  }
}

Deno.serve((req) => handlePushNotify(req, configFromEnv()))
