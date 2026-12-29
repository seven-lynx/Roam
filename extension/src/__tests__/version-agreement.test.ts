// The version lives in three files, and an upload that disagrees ships a package the
// stores label differently from the Sentry release the build baked in. E11's grep was
// a person reading three lines; this runs in the suite instead.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const PKG = join(__dirname, '..', '..');

function versionOf(file: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(join(PKG, file), 'utf8'));
  if (parsed === null || typeof parsed !== 'object') return undefined;
  return (parsed as { version?: unknown }).version;
}

describe('version agreement', () => {
  const files = ['package.json', 'manifest.json', 'manifest.firefox.json'];

  it('names one version in both manifests and package.json', () => {
    const versions = files.map(versionOf);
    const unique = new Set(versions);

    expect(unique.size).toBe(1);
    expect(versions[0]).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('has the release note the store form asks for', () => {
    const version = String(versionOf('package.json'));

    expect(existsSync(join(PKG, 'release-notes', `${version}.txt`))).toBe(true);
  });
});
