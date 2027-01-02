/**
 * The README tour opens once, on the homepage, and nowhere else.
 *
 * The shell mounts on every route and its mount effect used to open the README
 * unconditionally, so every page visit re-opened the tour over the page that
 * was asked for. The rule, from the owner: the first visit to the homepage
 * opens it; another page, a reload, a second visit or handheld never do.
 *
 * Two layers are pinned here - `ReadmeAutoOpen`, the component the shell
 * renders (the wiring), and `lib/readme-tour`, the decision it asks.
 */

import React from 'react';
import { act, render } from '@testing-library/react';
import { ReadmeAutoOpen } from '@/components/ReadmeAutoOpen';
import {
  README_OPENED_KEY,
  claimReadmeAutoOpen,
  hasSeenReadme,
  isDesktopPath,
  markReadmeSeen,
} from '@/lib/readme-tour';

const NON_HOME = ['/how-it-works', '/extensions', '/android', '/stats', '/changelog', '/profile', '/u/ada', '/collections/mine', '/support-roam'];

function store(initial: Record<string, string> = {}) {
  const data: Record<string, string> = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => { data[k] = v; },
    removeItem: (k: string) => { delete data[k]; },
  };
}

function withStorage(localStorageImpl: unknown, run: () => void) {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { value: localStorageImpl, configurable: true, writable: true });
  try { run(); } finally {
    if (had) Object.defineProperty(globalThis, 'localStorage', had);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

// ── the wiring the shell uses ───────────────────────────────────────────────

async function mountAutoOpen(props: Partial<React.ComponentProps<typeof ReadmeAutoOpen>> = {}) {
  const onOpen = jest.fn();
  const view = render(
    <ReadmeAutoOpen
      pathname="/"
      handheld={false}
      signedIn={false}
      walkthroughCompleted={false}
      onOpen={onOpen}
      {...props}
    />,
  );
  // The decision is deferred one tick so the handheld media query can settle.
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  return { onOpen, view };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('README auto-open, as the shell wires it', () => {
  it('opens once on the first homepage visit, and writes the flag as it opens', async () => {
    const { onOpen } = await mountAutoOpen({ pathname: '/' });
    expect(onOpen).toHaveBeenCalledTimes(1);
    // Written on open, not on close: a reload before dismissal stays closed.
    expect(localStorage.getItem(README_OPENED_KEY)).toBe('1');
  });

  it.each(['/how-it-works', '/extensions', '/stats'])('does not open on %s, and leaves no flag', async (path) => {
    const { onOpen } = await mountAutoOpen({ pathname: path });
    expect(onOpen).not.toHaveBeenCalled();
    expect(localStorage.getItem(README_OPENED_KEY)).toBeNull();
  });

  it('does not open on a second homepage visit, nor after a reload', async () => {
    const first = await mountAutoOpen({ pathname: '/' });
    expect(first.onOpen).toHaveBeenCalledTimes(1);
    first.view.unmount();

    const second = await mountAutoOpen({ pathname: '/' });
    expect(second.onOpen).not.toHaveBeenCalled();
  });

  it('stays closed when the operator has been home and then goes elsewhere', async () => {
    const first = await mountAutoOpen({ pathname: '/' });
    first.view.unmount();
    const other = await mountAutoOpen({ pathname: '/how-it-works' });
    other.view.unmount();
    const home = await mountAutoOpen({ pathname: '/' });
    expect(home.onOpen).not.toHaveBeenCalled();
  });

  it('never opens on handheld, and keeps the first desktop visit for later', async () => {
    const phone = await mountAutoOpen({ pathname: '/', handheld: true });
    expect(phone.onOpen).not.toHaveBeenCalled();
    expect(localStorage.getItem(README_OPENED_KEY)).toBeNull();
    phone.view.unmount();

    const desktop = await mountAutoOpen({ pathname: '/' });
    expect(desktop.onOpen).toHaveBeenCalledTimes(1);
  });

  it('waits for a signed-in operator to finish the first-run walkthrough', async () => {
    const waiting = await mountAutoOpen({ pathname: '/', signedIn: true, walkthroughCompleted: false });
    expect(waiting.onOpen).not.toHaveBeenCalled();
    waiting.view.unmount();

    const done = await mountAutoOpen({ pathname: '/', signedIn: true, walkthroughCompleted: true });
    expect(done.onOpen).toHaveBeenCalledTimes(1);
  });

  it('does not throw when storage refuses to answer (private mode)', async () => {
    const throwing = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('SecurityError'); },
      removeItem: () => { throw new Error('SecurityError'); },
    };
    const had = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { value: throwing, configurable: true, writable: true });
    try {
      const { onOpen } = await mountAutoOpen({ pathname: '/' });
      // Nothing can be remembered, so the tour opens rather than breaking the shell.
      expect(onOpen).toHaveBeenCalledTimes(1);
    } finally {
      if (had) Object.defineProperty(globalThis, 'localStorage', had);
    }
  });

  it('opens again once the flag is cleared', async () => {
    const first = await mountAutoOpen({ pathname: '/' });
    first.view.unmount();
    const second = await mountAutoOpen({ pathname: '/' });
    expect(second.onOpen).not.toHaveBeenCalled();
    second.view.unmount();

    localStorage.removeItem(README_OPENED_KEY);
    const third = await mountAutoOpen({ pathname: '/' });
    expect(third.onOpen).toHaveBeenCalledTimes(1);
  });
});

// ── the decision itself ─────────────────────────────────────────────────────

describe('which routes count as the homepage', () => {
  it('accepts the homepage and its desktop alias', () => {
    expect(isDesktopPath('/')).toBe(true);
    expect(isDesktopPath('/desktop')).toBe(true);
    expect(isDesktopPath('/desktop/')).toBe(true);
  });

  it.each(NON_HOME)('rejects %s', (path) => {
    expect(isDesktopPath(path)).toBe(false);
  });

  it('rejects a locale-prefixed home: the app routes no locale, so it is not home', () => {
    expect(isDesktopPath('/en')).toBe(false);
    expect(isDesktopPath('/en/desktop')).toBe(false);
    expect(isDesktopPath('/fr')).toBe(false);
  });
});

describe('the readme-tour decisions', () => {
  it('opens on a first visit to the homepage', () => {
    withStorage(store(), () => {
      expect(claimReadmeAutoOpen('/', false)).toBe(true);
    });
  });

  it.each(NON_HOME)('does not open on %s, even with nothing remembered', (path) => {
    const s = store();
    withStorage(s, () => {
      expect(claimReadmeAutoOpen(path, false)).toBe(false);
      // And it leaves no mark, so the homepage visit is still a first one.
      expect(s.data[README_OPENED_KEY]).toBeUndefined();
    });
  });

  it('does not open again on a second visit, or after a reload of the homepage', () => {
    const s = store();
    withStorage(s, () => {
      expect(claimReadmeAutoOpen('/', false)).toBe(true);
      expect(claimReadmeAutoOpen('/', false)).toBe(false);
      expect(claimReadmeAutoOpen('/', false)).toBe(false);
    });
  });

  it('remembers across pages: home, then elsewhere, then home again stays closed', () => {
    const s = store();
    withStorage(s, () => {
      expect(claimReadmeAutoOpen('/', false)).toBe(true);
      for (const path of NON_HOME) expect(claimReadmeAutoOpen(path, false)).toBe(false);
      expect(claimReadmeAutoOpen('/', false)).toBe(false);
    });
  });

  it('records the visit on open, not on close', () => {
    const s = store();
    withStorage(s, () => {
      claimReadmeAutoOpen('/', false);
      expect(hasSeenReadme()).toBe(true);
    });
  });

  it('never opens on handheld, and keeps the visit for the desktop', () => {
    const s = store();
    withStorage(s, () => {
      expect(claimReadmeAutoOpen('/', true)).toBe(false);
      expect(s.data[README_OPENED_KEY]).toBeUndefined();
      expect(claimReadmeAutoOpen('/', false)).toBe(true);
    });
  });

  it('opens again once the flag is cleared', () => {
    const s = store();
    withStorage(s, () => {
      expect(claimReadmeAutoOpen('/', false)).toBe(true);
      expect(claimReadmeAutoOpen('/', false)).toBe(false);
      delete s.data[README_OPENED_KEY];
      expect(claimReadmeAutoOpen('/', false)).toBe(true);
    });
  });
});

describe('storage that refuses to cooperate', () => {
  it('reads as not yet seen in private mode, and never throws', () => {
    const throwing = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('SecurityError'); },
      removeItem: () => { throw new Error('SecurityError'); },
    };
    withStorage(throwing, () => {
      expect(hasSeenReadme()).toBe(false);
      expect(() => markReadmeSeen()).not.toThrow();
      expect(claimReadmeAutoOpen('/', false)).toBe(true);
    });
  });

  it('reads as not yet seen during SSR, where there is no window', () => {
    withStorage(undefined, () => {
      expect(hasSeenReadme()).toBe(false);
      expect(claimReadmeAutoOpen('/', false)).toBe(true);
    });
  });
});
