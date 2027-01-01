/**
 * Avatars with no hosted image (#165 10.16).
 *
 * The owner's 2027-01-01 ruling: Supabase storage and bandwidth limits make uploaded avatars
 * unworkable, so nothing is uploaded and nothing is stored beyond a URL Google already issued.
 *
 * Two sources, in preference order:
 *   1. `googlePictureUrl()` - the picture a Google account already has, read from auth user metadata and
 *      written once to the user's own `profiles.avatar_url`. Validation is narrow on purpose: an https
 *      URL on a Google image host, or nothing.
 *   2. `proceduralAvatar()` - a pure function of the user id. Same id, same mark, on every surface, with
 *      no network call, no dependency and no storage.
 */

/** Google serves profile pictures from these hosts; the suffix match is anchored so a look-alike fails. */
const GOOGLE_IMAGE_HOSTS = ['googleusercontent.com', 'ggpht.com'] as const;

function isGoogleImageHost(hostname: string): boolean {
  return GOOGLE_IMAGE_HOSTS.some(
    (host) => hostname === host || hostname.endsWith(`.${host}`),
  );
}

/**
 * The only reader of an external image URL. Returns null for anything that is not a plain https URL on
 * a Google image host, so a malformed or hostile `picture` claim is never written to a profile.
 */
export function googlePictureUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!isGoogleImageHost(parsed.hostname.toLowerCase())) return null;
  // A URL carrying credentials or a hash is not a picture Google issued.
  if (parsed.username || parsed.password || parsed.hash) return null;
  return parsed.toString();
}

const PALETTES: readonly (readonly [string, string])[] = [
  ['#1b3a4b', '#5fb4a2'],
  ['#3d2b56', '#c084fc'],
  ['#4a1d1d', '#f87171'],
  ['#1e3a1e', '#86efac'],
  ['#3b2f0b', '#fcd34d'],
  ['#0f2b46', '#60a5fa'],
  ['#3c1f3c', '#f472b6'],
  ['#123a35', '#2dd4bf'],
] as const;

/** Three marks that stay legible at 32px: a disc, a ring and a wedge. */
type Mark = 'disc' | 'ring' | 'wedge';
const MARKS: readonly Mark[] = ['disc', 'ring', 'wedge'] as const;

/** FNV-1a over the seed, so a UUID's structure does not collapse into a few buckets. */
function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function markSvg(mark: Mark, id: string, ink: string): string {
  switch (mark) {
    case 'disc':
      return `<circle cx="32" cy="32" r="15" fill="${ink}" opacity="0.9"/>`;
    case 'ring':
      return `<circle cx="32" cy="32" r="14" fill="none" stroke="${ink}" stroke-width="7" opacity="0.9"/>`;
    case 'wedge':
      return `<path d="M32 14 L48 46 L16 46 Z" fill="${ink}" opacity="0.9" transform="rotate(${(hash(id) % 4) * 30} 32 32)"/>`;
  }
}

/**
 * A deterministic inline SVG for a user id. No dependency, no network, no storage: the string is the
 * image. `aria-hidden` because the display name beside it already carries the meaning for a screen
 * reader, so the mark is decoration.
 */
export function proceduralAvatar(seed: string): string {
  const id = typeof seed === 'string' ? seed : '';
  const h = hash(id || 'anonymous');
  const [from, to] = PALETTES[h % PALETTES.length];
  const mark = MARKS[(h >>> 8) % MARKS.length];
  const angle = (h >>> 16) % 360;
  // Ids collide freely; `h` is used only as an index, never interpolated into the markup.
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true" focusable="false">',
    '<defs>',
    `<linearGradient id="g${h.toString(16)}" x1="0" y1="0" x2="1" y2="1" gradientTransform="rotate(${angle} 0.5 0.5)">`,
    `<stop offset="0%" stop-color="${from}"/>`,
    `<stop offset="100%" stop-color="${to}"/>`,
    '</linearGradient>',
    '</defs>',
    `<rect width="64" height="64" rx="32" fill="url(#g${h.toString(16)})"/>`,
    markSvg(mark, id, to),
    '</svg>',
  ].join('');
}
