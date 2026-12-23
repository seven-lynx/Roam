import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach, vi } from 'vitest';

// The service worker's auth module talks to Supabase and Sentry; both are faked so
// these tests exercise the implicit-grant guard and never reach the network.
const { auth } = vi.hoisted(() => ({
  auth: {
    setSession: vi.fn(),
    getSession: vi.fn(),
    refreshSession: vi.fn(),
  },
}));

vi.mock('../lib/supabase', () => ({
  getSupabase: () => ({ auth }),
  clearAuthStorage: vi.fn(),
}));
vi.mock('../lib/sentry', () => ({
  Sentry: { captureException: vi.fn(), captureMessage: vi.fn() },
}));

import { saveSession, saveSessionFromSender } from '../background/auth';
import { AUTH_FLOW_KEY, AUTH_FLOW_TTL } from '../lib/auth-flow';
import type { AuthFlowState } from '../lib/auth-flow';

const CALLBACK_SENDER = { id: 'test-extension-id', tab: { id: 11 } };
const ATTACKER_ACCESS = 'attacker-access-token';
const ATTACKER_REFRESH = 'attacker-refresh-token';
const UNVERIFIED = 'Sign-in could not be verified. Please try again.';

function session() {
  return {
    data: {
      session: {
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: { email: 'ada@example.com', id: 'u1', app_metadata: { provider: 'google' } },
      },
    },
    error: null,
  };
}

async function seedFlow(overrides: Partial<AuthFlowState> = {}): Promise<AuthFlowState> {
  const flow = { tabId: 11, windowId: 2, startedAt: Date.now(), ...overrides };
  await chrome.storage.session.set({ [AUTH_FLOW_KEY]: flow });
  return flow;
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.setSession.mockResolvedValue({ error: null });
  auth.getSession.mockResolvedValue(session());
});

describe('implicit-grant callback without a pending sign-in', () => {
  it('saves nothing when no AUTH_FLOW marker is pending', async () => {
    const res = await saveSession(ATTACKER_ACCESS, ATTACKER_REFRESH);

    expect(res).toEqual({ ok: false, error: UNVERIFIED });
    expect(auth.setSession).not.toHaveBeenCalled();
    const stored = await chrome.storage.session.get(AUTH_FLOW_KEY);
    expect(stored[AUTH_FLOW_KEY]).toBeUndefined();
  });

  it('saves nothing when a caller supplies a fabricated flow proof', async () => {
    const fabricated = { tabId: 11, windowId: 2, startedAt: Date.now() };
    const res = await saveSessionFromSender(ATTACKER_ACCESS, ATTACKER_REFRESH, CALLBACK_SENDER, fabricated);

    expect(res).toEqual({ ok: false, error: UNVERIFIED });
    expect(auth.setSession).not.toHaveBeenCalled();
  });

  it('saves nothing when the marker has expired', async () => {
    const flow = await seedFlow({ startedAt: Date.now() - AUTH_FLOW_TTL - 1 });
    const res = await saveSessionFromSender(ATTACKER_ACCESS, ATTACKER_REFRESH, CALLBACK_SENDER, flow);

    expect(res).toEqual({ ok: false, error: UNVERIFIED });
    expect(auth.setSession).not.toHaveBeenCalled();
  });
});

describe('forged or wrong-tab callback sender', () => {
  it('refuses a sender from another extension', async () => {
    const flow = await seedFlow();
    const res = await saveSessionFromSender(ATTACKER_ACCESS, ATTACKER_REFRESH, { ...CALLBACK_SENDER, id: 'evil-extension' }, flow);

    expect(res).toEqual({ ok: false, error: UNVERIFIED });
    expect(auth.setSession).not.toHaveBeenCalled();
    const stored = await chrome.storage.session.get(AUTH_FLOW_KEY);
    expect(stored[AUTH_FLOW_KEY]).toMatchObject({ tabId: 11 });
  });

  it('refuses a message from a different tab', async () => {
    const flow = await seedFlow();
    const res = await saveSessionFromSender(ATTACKER_ACCESS, ATTACKER_REFRESH, { ...CALLBACK_SENDER, tab: { id: 99 } }, flow);

    expect(res).toEqual({ ok: false, error: UNVERIFIED });
    expect(auth.setSession).not.toHaveBeenCalled();
    const stored = await chrome.storage.session.get(AUTH_FLOW_KEY);
    expect(stored[AUTH_FLOW_KEY]).toMatchObject({ tabId: 11 });
  });

  it('refuses a message with no sender tab', async () => {
    const flow = await seedFlow();
    const res = await saveSessionFromSender(ATTACKER_ACCESS, ATTACKER_REFRESH, { id: 'test-extension-id' }, flow);

    expect(res).toEqual({ ok: false, error: UNVERIFIED });
    expect(auth.setSession).not.toHaveBeenCalled();
  });
});

describe('legitimate callback flow', () => {
  it('stores the tokens and consumes the marker on success', async () => {
    const flow = await seedFlow();
    const res = await saveSessionFromSender('access-token', 'refresh-token', CALLBACK_SENDER, flow);

    expect(auth.setSession).toHaveBeenCalledWith({
      access_token: 'access-token',
      refresh_token: 'refresh-token',
    });
    expect(res).toMatchObject({ ok: true, data: { signedIn: true, email: 'ada@example.com' } });
    const stored = await chrome.storage.session.get(AUTH_FLOW_KEY);
    expect(stored[AUTH_FLOW_KEY]).toBeUndefined();
  });

  it('keeps the marker when setSession fails so the user can retry', async () => {
    const flow = await seedFlow();
    auth.setSession.mockResolvedValue({ error: { message: 'Network request failed' } });

    const res = await saveSessionFromSender('access-token', 'refresh-token', CALLBACK_SENDER, flow);

    expect(res).toEqual({ ok: false, error: 'Network request failed' });
    const stored = await chrome.storage.session.get(AUTH_FLOW_KEY);
    expect(stored[AUTH_FLOW_KEY]).toMatchObject({ tabId: 11 });
  });
});

describe('callback.html web-accessible-resources', () => {
  const manifests = ['manifest.json', 'manifest.firefox.json'];

  it.each(manifests)('%s exposes callback.html only to the production project origin', (file) => {
    const manifest = JSON.parse(
      readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'),
    ) as { web_accessible_resources?: { resources?: string[]; matches?: string[] }[] };

    const entries = (manifest.web_accessible_resources ?? []).filter(
      (entry) => (entry.resources ?? []).includes('callback.html'),
    );

    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.matches).toEqual(['https://yrhckctwtdjowulfuaqc.supabase.co/*']);
      expect(entry.matches).not.toContain('https://*.supabase.co/*');
    }
  });
});
