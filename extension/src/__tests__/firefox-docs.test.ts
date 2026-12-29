// E9's grep, as a test. The docs claimed twice that the Firefox build stubbed
// Sentry out - once in TESTING.md, once in README.md - months after the stub was
// deleted, and nothing failed. The phrase list is narrow on purpose: the changelog
// has to be able to say "the no-op stub is gone".

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const PKG = join(__dirname, '..', '..');

const STALE = [
  /stubs? Sentry out/i,
  /Firefox builds? (?:stubs?|has no) Sentry/i,
  /Sentry is stubbed/i,
  /SDK absent/i,
  /stub markers/i,
];

function docs(): string[] {
  return readdirSync(PKG)
    .filter((name) => name.endsWith('.md'))
    .map((name) => join(PKG, name));
}

describe('Firefox reporting claims', () => {
  it('flags the sentence the docs used to carry, and not the changelog line that replaces it', () => {
    const hits = (text: string) => STALE.some((pattern) => pattern.test(text));

    expect(hits('`SENTRY_DSN` is optional; Firefox builds stub Sentry out entirely.')).toBe(true);
    expect(hits('No stub markers from the removed no-op Sentry build')).toBe(true);
    expect(hits('The no-op stub is gone: both builds carry the same consent-gated facade.')).toBe(
      false
    );
  });

  it('has documents to check', () => {
    expect(docs().length).toBeGreaterThanOrEqual(5);
  });

  it('no document claims Firefox reporting is disabled', () => {
    const offenders = docs()
      .filter((file) => {
        const text = readFileSync(file, 'utf8');
        return STALE.some((pattern) => pattern.test(text));
      })
      .map((file) => relative(PKG, file));

    expect(offenders).toEqual([]);
  });
});
