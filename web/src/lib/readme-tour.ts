/**
 * Whether the desktop should open the README by itself.
 *
 * The README is an onboarding tour for the desktop: it opens once, on the
 * homepage, and never again once the operator has seen it. Every other page
 * leaves it closed - it stays reachable from its desktop icon and from the
 * launcher, so nothing is lost by not opening it there.
 */

/** Set the first time the README opens by itself; read on every desktop mount. */
export const README_OPENED_KEY = 'roam-readme-opened';

/** The desktop routes: the homepage, and its long-standing `/desktop` alias. */
const DESKTOP_PATHS = ['/', '/desktop'];

/** True on the desktop routes only - a locale prefix never makes a page home. */
export function isDesktopPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const path = pathname.replace(/\/+$/, '') || '/';
  return DESKTOP_PATHS.includes(path);
}

/**
 * True when the README has already opened by itself on this device.
 *
 * Storage can be unavailable (private mode, a locked-down profile) and this
 * runs during hydration, where there is no `window` at all: both read as
 * "not opened yet" rather than throwing, and the caller's write is the one
 * that has to tolerate failing.
 */
export function hasSeenReadme(): boolean {
  try {
    return globalThis.localStorage?.getItem(README_OPENED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Records that the README has opened; a refused write must not break the tour. */
export function markReadmeSeen(): void {
  try {
    globalThis.localStorage?.setItem(README_OPENED_KEY, '1');
  } catch { /* private mode, quota, or no window: the tour still opened */ }
}

/**
 * Marks the README seen only if this mount is allowed to open it: the desktop,
 * not handheld, and not mid-walkthrough. Returns whether the caller should open.
 */
export function claimReadmeAutoOpen(pathname: string, handheld: boolean): boolean {
  if (!isDesktopPath(pathname) || handheld) return false;
  if (hasSeenReadme()) return false;
  // Written on open, not on close: a reload before the window is dismissed
  // must not show the tour again.
  markReadmeSeen();
  return true;
}
