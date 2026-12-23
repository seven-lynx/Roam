/**
 * Shared URL utility functions for domain extraction and favicon URLs.
 * Used across TopSites, SavedUrlsManager, CollectionsManager, and collection pages.
 */

/**
 * Extract a clean domain from a URL string.
 * Strips protocol and www. prefix.
 * Returns the original string if parsing fails.
 */
export function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/**
 * Get a Google favicon URL for a given domain.
 * Returns an empty string if the domain is empty.
 */
export function getFaviconUrl(domain: string, size = 32): string {
  if (!domain) return '';
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}`;
}

/**
 * Canonicalise an http(s) URL the way the backend stores `urls.url`.
 * Mirrors `normalizeUrl()` in `supabase/functions/_shared/normalise.ts`;
 * returns null for input that is not an absolute http(s) URL.
 */
export function normalizeUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    u.protocol = 'https:';
    u.hostname = u.hostname.toLowerCase();
    if (u.hostname.startsWith('www.')) u.hostname = u.hostname.slice(4);
    const strip = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'fbclid',
      'gclid',
      'mc_cid',
      'mc_eid',
      'ref',
    ];
    strip.forEach((param) => u.searchParams.delete(param));
    u.hash = '';
    if (u.pathname !== '/' && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return null;
  }
}
