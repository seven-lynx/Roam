/**
 * Avatar upload helpers (#165 10.16 / 11.24).
 *
 * The policy lives in two places and they must agree: this module validates before the upload so a
 * person gets a sentence instead of a Storage error, and the `avatars` bucket enforces the same type
 * list and size cap server-side (`supabase/migrations/20270101000000_profile_avatar_storage.sql`).
 */

export const AVATAR_BUCKET = 'avatars';
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/**
 * One object per user, so a replacement overwrites instead of accumulating. The uploaded file's own
 * name is deliberately ignored: the bucket policy matches on the first path segment, and a stable
 * suffix means an extension change never orphans the previous object.
 */
export function avatarObjectPath(userId: string): string {
  return `${userId}/avatar.png`;
}

export function validateAvatarFile(file: File | null): string | null {
  if (!file) return 'Choose an image first.';
  if (!(AVATAR_MIME_TYPES as readonly string[]).includes(file.type)) {
    return 'Use a PNG, JPEG or WebP image.';
  }
  if (file.size > AVATAR_MAX_BYTES) return 'Use an image under 2 MB.';
  return null;
}

/**
 * Public URL for a stored avatar. The `t` suffix is a cache-buster: the object path is stable across
 * replacements, so without it a browser would keep serving the previous image after an upload.
 */
export function avatarPublicUrl(supabaseUrl: string, objectPath: string, cacheBust = 0): string {
  const base = supabaseUrl.replace(/\/+$/, '');
  return `${base}/storage/v1/object/public/${AVATAR_BUCKET}/${objectPath}?t=${cacheBust}`;
}
