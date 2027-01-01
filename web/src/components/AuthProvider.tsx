'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { syncGoogleAvatar } from '@/lib/google-avatar';

// Stable singleton — avoids re-creating the client on every render
const supabaseClient = createClient();
export interface Profile {
  id: string;
  username: string | null;
  email: string;
  bio?: string;
  avatar_url?: string;
  walkthrough_completed_at?: string | null;
}

interface AuthContextValue {
  session: Session | null;
  profile: Profile | null;
  /** Last profile-load failure, or null when the read succeeded. */
  error: string | null;
  loading: boolean;
  walkthroughCompleted: boolean;
  /** Re-fetches the profile from the DB (e.g. after the walkthrough finishes). */
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  session: null,
  profile: null,
  error: null,
  loading: true,
  walkthroughCompleted: false,
  refresh: async () => undefined,
});

export function useAuth() {
  return useContext(AuthContext);
}

interface AuthProviderProps {
  initialSession: Session | null;
  children: React.ReactNode;
}

export function AuthProvider({ initialSession, children }: AuthProviderProps) {
  const supabase = supabaseClient;
  const [session, setSession] = useState<Session | null>(initialSession);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const loadProfile = useCallback(
    async (userId: string) => {
      const { data, error: loadError } = await supabase
        .from('profiles')
        .select('id, username, email, bio, avatar_url, walkthrough_completed_at')
        .eq('id', userId)
        .single();
      setError(loadError ? loadError.message : null);
      setProfile(data ?? null);
    },
    [supabase],
  );

  // Load profile whenever session changes.
  useEffect(() => {
    if (session?.user.id) {
      loadProfile(session.user.id);
    } else {
      setProfile(null);
      setError(null);
    }
  }, [session, loadProfile]);

  /**
   * A Google account carries a picture already (#165 10.16). Write it once to this user's own profile
   * row - no upload, no bucket - and only while `avatar_url` is still empty, so a user who has their
   * own avatar is never overwritten. A failure here is silent by design: the generated mark still
   * renders, and a profile that cannot be written is not an error the visitor can act on.
   */
  useEffect(() => {
    if (!profile || !session?.user) return;
    if (profile.avatar_url) return;
    let cancelled = false;
    void (async () => {
      const result = await syncGoogleAvatar(
        supabase as unknown as Parameters<typeof syncGoogleAvatar>[0],
        session.user,
        profile.avatar_url,
      );
      if (cancelled || result.outcome !== 'stored') return;
      setProfile((prev) => (prev ? { ...prev, avatar_url: result.url ?? undefined } : prev));
    })();
    return () => {
      cancelled = true;
    };
  }, [profile, session, supabase]);

  const refresh = useCallback(async () => {
    if (session?.user.id) await loadProfile(session.user.id);
  }, [session, loadProfile]);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession);
      setLoading(false);
    });

    return () => subscription.unsubscribe();
  }, [supabase, initialSession]);

  return (
    <AuthContext.Provider value={{ session, profile, error, loading, walkthroughCompleted: profile?.walkthrough_completed_at != null, refresh }}>
      {children}
    </AuthContext.Provider>
  );
}