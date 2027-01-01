/**
 * Writing a Google profile picture onto the user's OWN profile row (#165 10.16).
 *
 * No migration and no storage: `profiles.avatar_url` already exists, RLS already restricts the write to
 * the owner, and the value is a URL Google issued. `googlePictureUrl()` is the gate, so a malformed or
 * hostile `picture` claim is never stored. This runs once, when a Google account signs in and its profile
 * row has no avatar yet - it never overwrites a value that is already there.
 */
import { googlePictureUrl } from '@/lib/procedural-avatar';

/** The subset of the Supabase user this needs, so a test can pass a plain object. */
export interface AvatarUser {
  id: string;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
}

/** Supabase names the field `picture`; older payloads and other providers use `avatar_url`. */
export function readGooglePicture(user: AvatarUser | null | undefined): string | null {
  if (!user) return null;
  const meta = user.user_metadata ?? {};
  return googlePictureUrl(meta.picture) ?? googlePictureUrl(meta.avatar_url);
}

/**
 * True when the account actually signed in with Google. `app_metadata.provider` is written by the auth
 * server and is not something a client can set, so it is the field that decides.
 */
export function signedInWithGoogle(user: AvatarUser | null | undefined): boolean {
  const provider = user?.app_metadata?.provider;
  return provider === 'google';
}

export interface AvatarWriteResult {
  /** 'stored' when a row was updated, otherwise the reason nothing happened. */
  outcome: 'stored' | 'not-google' | 'no-picture' | 'already-set' | 'rejected' | 'failed';
  url: string | null;
  error?: string;
}

/** The minimum of the Supabase client this function touches. */
export interface AvatarWriter {
  from(table: string): {
    update(values: Record<string, unknown>): {
      eq(column: string, value: string): {
        is(column: string, value: null): Promise<{ error: { message: string } | null }>;
      };
    };
  };
}

/**
 * Write the Google picture once. `currentAvatarUrl` is the value already on the profile row; a non-empty
 * one wins, so a user who picked their own avatar is never overwritten.
 */
export async function syncGoogleAvatar(
  client: AvatarWriter,
  user: AvatarUser | null | undefined,
  currentAvatarUrl: string | null | undefined,
): Promise<AvatarWriteResult> {
  if (!signedInWithGoogle(user)) return { outcome: 'not-google', url: null };
  const url = readGooglePicture(user);
  if (!url) return { outcome: 'no-picture', url: null };
  if (currentAvatarUrl) return { outcome: 'already-set', url: currentAvatarUrl };

  const { error } = await client
    .from('profiles')
    .update({ avatar_url: url })
    .eq('id', user!.id)
    .is('avatar_url', null);

  if (error) return { outcome: 'failed', url: null, error: error.message };
  return { outcome: 'stored', url };
}
