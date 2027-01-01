/**
 * Avatars without a hosted image (#165 10.16, redesigned by the owner's 2027-01-01 ruling).
 *
 * Two sources, one rule: nothing is uploaded and nothing is stored beyond a URL Google already issued.
 * `proceduralAvatar(seed)` is a pure function of the user id, so the same person is the same mark on
 * every surface and no network call is made to draw it. `googlePictureUrl()` is the only reader of an
 * external image URL, and it refuses anything that is not an https URL on a Google image host.
 */
import { proceduralAvatar, googlePictureUrl } from '@/lib/procedural-avatar';
import { readGooglePicture, signedInWithGoogle, syncGoogleAvatar } from '@/lib/google-avatar';
import type { AvatarWriter } from '@/lib/google-avatar';
import React from 'react';
import { render, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { Avatar } from '@/components/UI';

describe('proceduralAvatar', () => {
  it('is deterministic: the same id is the same SVG', () => {
    expect(proceduralAvatar('user-1')).toBe(proceduralAvatar('user-1'));
  });

  it('differs across ids', () => {
    const a = proceduralAvatar('user-1');
    const b = proceduralAvatar('user-2');
    expect(a).not.toBe(b);
  });

  it('does not collide across a realistic spread of ids', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) seen.add(proceduralAvatar(`00000000-0000-4000-8000-${String(i).padStart(12, '0')}`));
    // A small palette and mark set is fine; every id resolving to one single mark is not.
    expect(seen.size).toBeGreaterThan(40);
  });

  it('returns a self-contained inline SVG with no external reference', () => {
    const svg = proceduralAvatar('user-1');
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg).toContain('</svg>');
    expect(svg).toContain('<defs>');
    expect(svg).toContain('linearGradient');
    // No network, no font, no raster: the only URL allowed is the SVG namespace, which is not fetched,
    // and the fill reference points inside this same document (`url(#g...)`), not outward.
    const withoutNs = svg.replace('xmlns="http://www.w3.org/2000/svg"', '');
    expect(withoutNs).not.toMatch(/https?:\/\//);
    expect(svg).not.toMatch(/<image|xlink:href|<use |@import|url\((?!#)/);
  });

  it('is accessible to the screen reader as a decorative mark', () => {
    expect(proceduralAvatar('user-1')).toContain('aria-hidden');
  });

  it('handles an empty or hostile seed without throwing and without changing shape', () => {
    expect(proceduralAvatar('').startsWith('<svg')).toBe(true);
    expect(proceduralAvatar('<script>').startsWith('<svg')).toBe(true);
    // A seed that looks like markup must not close the element early.
    expect(proceduralAvatar('</svg><script>').match(/<\/svg>/g)?.length).toBe(1);
  });
});

describe('googlePictureUrl', () => {
  it('accepts an https URL on a Google image host', () => {
    expect(googlePictureUrl('https://lh3.googleusercontent.com/a/photo=1'))
      .toBe('https://lh3.googleusercontent.com/a/photo=1');
  });

  it('accepts the picture field Google issues for a Google account', () => {
    expect(googlePictureUrl('https://lh3.googleusercontent.com/a/ACg8ocL=1')).toBeTruthy();
  });

  it('rejects a non-https URL', () => {
    expect(googlePictureUrl('http://lh3.googleusercontent.com/a/photo=1')).toBeNull();
  });

  it('rejects a non-Google host, however plausible', () => {
    expect(googlePictureUrl('https://evil.example.com/lh3.googleusercontent.com.png')).toBeNull();
    expect(googlePictureUrl('https://googleusercontent.com.evil.example.com/a.png')).toBeNull();
  });

  it('rejects a look-alike Google suffix that is not a Google host', () => {
    expect(googlePictureUrl('https://notgoogleusercontent.com/a.png')).toBeNull();
  });

  it('rejects a non-string, empty or malformed value', () => {
    expect(googlePictureUrl(null)).toBeNull();
    expect(googlePictureUrl(undefined)).toBeNull();
    expect(googlePictureUrl('')).toBeNull();
    expect(googlePictureUrl('not a url')).toBeNull();
    expect(googlePictureUrl('javascript:alert(1)')).toBeNull();
    expect(googlePictureUrl(42)).toBeNull();
  });
});

/** A client that records what was written, so the test asserts on the call, not on a mock's mood. */
function fakeClient(error: { message: string } | null = null) {
  const calls: { table?: string; values?: Record<string, unknown>; eq?: [string, string]; is?: [string, null] } = {};
  const client: AvatarWriter = {
    from(table) {
      calls.table = table;
      return {
        update(values) {
          calls.values = values;
          return {
            eq(column, value) {
              calls.eq = [column, value];
              return {
                is(column2, value2) {
                  calls.is = [column2, value2];
                  return Promise.resolve({ error });
                },
              };
            },
          };
        },
      };
    },
  };
  return { client, calls };
}

const googleUser = {
  id: 'user-1',
  app_metadata: { provider: 'google' },
  user_metadata: { picture: 'https://lh3.googleusercontent.com/a/photo=1' },
};

describe('signedInWithGoogle', () => {
  it('reads the provider the auth server writes, not a client-set field', () => {
    expect(signedInWithGoogle(googleUser)).toBe(true);
    expect(signedInWithGoogle({ id: 'u', app_metadata: { provider: 'email' } })).toBe(false);
    expect(signedInWithGoogle({ id: 'u', user_metadata: { provider: 'google' } })).toBe(false);
    expect(signedInWithGoogle(null)).toBe(false);
  });
});

describe('readGooglePicture', () => {
  it('reads picture, then avatar_url', () => {
    expect(readGooglePicture(googleUser)).toBe('https://lh3.googleusercontent.com/a/photo=1');
    expect(readGooglePicture({ id: 'u', user_metadata: { avatar_url: 'https://lh3.googleusercontent.com/a/x=1' } }))
      .toBe('https://lh3.googleusercontent.com/a/x=1');
  });

  it('ignores a picture on a non-Google host', () => {
    expect(readGooglePicture({ id: 'u', user_metadata: { picture: 'https://evil.example.com/a.png' } })).toBeNull();
  });
});

describe('syncGoogleAvatar', () => {
  it('writes the Google picture to the owner row, only while avatar_url is null', async () => {
    const { client, calls } = fakeClient();
    const result = await syncGoogleAvatar(client, googleUser, null);
    expect(result).toEqual({ outcome: 'stored', url: 'https://lh3.googleusercontent.com/a/photo=1' });
    expect(calls.table).toBe('profiles');
    expect(calls.values).toEqual({ avatar_url: 'https://lh3.googleusercontent.com/a/photo=1' });
    expect(calls.eq).toEqual(['id', 'user-1']);
    expect(calls.is).toEqual(['avatar_url', null]);
  });

  it('never stores a malformed or non-Google picture', async () => {
    for (const picture of ['javascript:alert(1)', 'http://lh3.googleusercontent.com/a/x', 'not a url', 'https://evil.example.com/a.png']) {
      const { client, calls } = fakeClient();
      const result = await syncGoogleAvatar(client, { id: 'u', app_metadata: { provider: 'google' }, user_metadata: { picture } }, null);
      expect(result.outcome).toBe('no-picture');
      expect(calls.values).toBeUndefined();
    }
  });

  it('never writes for an account that did not sign in with Google', async () => {
    const { client, calls } = fakeClient();
    const result = await syncGoogleAvatar(client, { id: 'u', app_metadata: { provider: 'email' }, user_metadata: googleUser.user_metadata }, null);
    expect(result.outcome).toBe('not-google');
    expect(calls.values).toBeUndefined();
  });

  it('does not overwrite an avatar the user already has', async () => {
    const { client, calls } = fakeClient();
    const result = await syncGoogleAvatar(client, googleUser, 'https://lh3.googleusercontent.com/a/other=1');
    expect(result.outcome).toBe('already-set');
    expect(calls.values).toBeUndefined();
  });

  it('reports a write failure instead of claiming success', async () => {
    const { client } = fakeClient({ message: 'permission denied' });
    const result = await syncGoogleAvatar(client, googleUser, null);
    expect(result.outcome).toBe('failed');
    expect(result.error).toBe('permission denied');
  });
});

describe('Avatar image hardening', () => {
  const googleUrl = 'https://lh3.googleusercontent.com/a/photo=1';

  it('carries no-referrer, lazy loading and async decoding', () => {
    const { container } = render(<Avatar name="Dana" seed="user-7" url={googleUrl} />);
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(img.getAttribute('loading')).toBe('lazy');
    expect(img.getAttribute('decoding')).toBe('async');
  });

  it('falls back to the procedural mark when the picture fails to load', () => {
    const { container } = render(<Avatar name="Dana" seed="user-7" url={googleUrl} />);
    const img = container.querySelector('img') as HTMLImageElement;
    expect(img).not.toBeNull();

    fireEvent.error(img);

    // The dead URL is gone, and the same seed drew the mark it would have drawn without a picture.
    expect(container.querySelector('img')).toBeNull();
    const mark = container.firstChild as HTMLElement;
    expect(mark.querySelector('svg')).not.toBeNull();
    // Same mark the same seed would have drawn without a picture: compare the elements, not the
    // markup string, because jsdom normalises attribute order and quoting.
    const expected = document.createElement('span');
    expected.innerHTML = proceduralAvatar('user-7');
    expect(mark.innerHTML.replace(/\s+/g, ' ')).toBe(expected.innerHTML.replace(/\s+/g, ' '));
  });

  it('does not resurrect the picture on a later render with the same url', () => {
    const { container, rerender } = render(<Avatar name="Dana" seed="user-7" url={googleUrl} />);
    fireEvent.error(container.querySelector('img') as HTMLImageElement);
    rerender(<Avatar name="Dana" seed="user-7" url={googleUrl} />);
    expect(container.querySelector('img')).toBeNull();
  });
});
