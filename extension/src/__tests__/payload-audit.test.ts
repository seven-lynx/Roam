// The payload stays technical-only (D4): no identity, no breadcrumb trail, no
// custom scope. E7's audit used to be a grep a person ran by eye, which read the
// extension's own `setUserInterests` as Sentry's `setUser`; this file is the same
// audit with the call's parenthesis as the anchor, so it runs in the suite.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(__dirname, '..');

/** A call, not a name: `setUserInterests(` is the extension's own, not Sentry's. */
const BANNED = /\b(?:setUser|addBreadcrumb|configureScope)\s*\(/;

/** Every `.ts` under `src`, minus the tests, which may quote the banned names. */
function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__') continue;
      sourceFiles(full, found);
    } else if (entry.endsWith('.ts')) {
      found.push(full);
    }
  }
  return found;
}

describe('payload audit', () => {
  it('flags an identity or breadcrumb call, and not a name that merely starts the same', () => {
    expect(BANNED.test('Sentry.setUser({ id: user.id });')).toBe(true);
    expect(BANNED.test('Sentry.addBreadcrumb({ message: "GET_ROAM" });')).toBe(true);
    expect(BANNED.test('configureScope((scope) => scope.setTag("a", "b"));')).toBe(true);
    expect(BANNED.test('return setUserInterests(req.mode, req.pillarIds, req.topicIds);')).toBe(
      false
    );
  });

  it('finds no source file that reaches for one', () => {
    const offenders = sourceFiles(SRC)
      .filter((file) => BANNED.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SRC, file));

    expect(offenders).toEqual([]);
  });
});
