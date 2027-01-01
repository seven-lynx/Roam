/**
 * Profile avatar upload (#165 10.16 / 11.24).
 *
 * The profile header rendered a gradient initial and never read `profiles.avatar_url`, and no
 * `avatars` Storage bucket existed. These assertions cover the pure helpers that decide the bucket
 * policy, the client-side validation, and the public URL shape.
 */
import { validateAvatarFile, avatarObjectPath, avatarPublicUrl } from '@/lib/avatar';

const MAX_BYTES = 2 * 1024 * 1024;

function fileOf(type: string, bytes: number, name = 'me.png'): File {
  const blob = new Blob([new Uint8Array(bytes)], { type });
  return new File([blob], name, { type });
}

describe('validateAvatarFile', () => {
  it('accepts png, jpeg and webp under the size cap', () => {
    expect(validateAvatarFile(fileOf('image/png', 1024))).toBeNull();
    expect(validateAvatarFile(fileOf('image/jpeg', 1024))).toBeNull();
    expect(validateAvatarFile(fileOf('image/webp', 1024))).toBeNull();
  });

  it('rejects an empty selection', () => {
    expect(validateAvatarFile(null)).toBe('Choose an image first.');
  });

  it('rejects a type the bucket does not allow', () => {
    expect(validateAvatarFile(fileOf('image/gif', 1024))).toBe('Use a PNG, JPEG or WebP image.');
    expect(validateAvatarFile(fileOf('image/svg+xml', 1024))).toBe('Use a PNG, JPEG or WebP image.');
  });

  it('rejects a file over the 2 MB bucket cap', () => {
    expect(validateAvatarFile(fileOf('image/png', MAX_BYTES + 1))).toBe('Use an image under 2 MB.');
    expect(validateAvatarFile(fileOf('image/png', MAX_BYTES))).toBeNull();
  });
});

describe('avatarObjectPath', () => {
  it('namespaces the object under the user id so the owner policy can match it', () => {
    expect(avatarObjectPath('user-1')).toBe('user-1/avatar.png');
  });

  it('keeps one object per user, so a replace overwrites rather than accumulates', () => {
    expect(avatarObjectPath('user-1')).toBe(avatarObjectPath('user-1'));
  });
});

describe('avatarPublicUrl', () => {
  it('builds the public bucket URL for the stored path', () => {
    expect(avatarPublicUrl('https://abc.supabase.co', 'user-1/avatar.png'))
      .toBe('https://abc.supabase.co/storage/v1/object/public/avatars/user-1/avatar.png?t=0');
  });

  it('appends a cache-buster so a replaced avatar is not served from cache', () => {
    expect(avatarPublicUrl('https://abc.supabase.co', 'user-1/avatar.png', 1700000000000))
      .toBe('https://abc.supabase.co/storage/v1/object/public/avatars/user-1/avatar.png?t=1700000000000');
  });
});
