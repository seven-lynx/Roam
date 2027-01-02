'use client';

import { useEffect } from 'react';
import { claimReadmeAutoOpen } from '@/lib/readme-tour';

export interface ReadmeAutoOpenProps {
  /** The route the shell is on; the tour is a homepage thing. */
  pathname: string;
  /** Effective layout - handheld operators open the README by hand. */
  handheld: boolean;
  /** Signed-in operator, if any; their first run owns the screen until it ends. */
  signedIn: boolean;
  /** Whether that operator has finished the first-run walkthrough. */
  walkthroughCompleted: boolean;
  /** Opens the README window. */
  onOpen: () => void;
}

/**
 * Opens the README tour by itself: once, on the homepage, first visit only.
 *
 * The shell mounts on every route, so this decision cannot live inside a
 * mount effect that always opens - it lives in `lib/readme-tour` and this
 * component only wires it to the window. Renders nothing.
 */
export function ReadmeAutoOpen({
  pathname,
  handheld,
  signedIn,
  walkthroughCompleted,
  onOpen,
}: ReadmeAutoOpenProps) {
  // Only delay while a signed-in operator is still inside the unskippable
  // first-run walkthrough - open as soon as they finish it.
  const waitingForWalkthrough = signedIn && !walkthroughCompleted;

  useEffect(() => {
    if (waitingForWalkthrough) return;
    // Defer a tick: on the first render `handheld` can still read as desktop,
    // because the SSR-safe media query and any persisted UI mode settle after
    // mount.
    const t = setTimeout(() => {
      if (handheld) return;
      if (!claimReadmeAutoOpen(pathname, handheld)) return;
      onOpen();
    }, 0);
    return () => clearTimeout(t);
  }, [pathname, handheld, waitingForWalkthrough, onOpen]);

  return null;
}
