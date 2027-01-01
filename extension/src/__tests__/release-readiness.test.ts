// src/__tests__/release-readiness.test.ts
//
// The release-readiness checklist is a promise to the next person: RR-01 through RR-33, each with a
// state and the proof that state rests on. This file fails when a row disappears, when the states
// stop being one of the four the doc defines, or when the README stops linking the doc. It reads
// tracked files only, so a clean clone passes.
//
// Run: pnpm -C extension exec vitest run src/__tests__/release-readiness.test.ts

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');
const READINESS = join(ROOT, 'docs', 'RELEASE_READINESS.md');
const README = join(ROOT, 'README.md');

const STATES = ['DONE', 'PARTIAL', 'MISSING', 'N/A'];
const PLACEHOLDERS = new Set(['-', '—', 'TBD', 'TODO', 'n/a', '']);
const FIRST = 1;
const LAST = 33;

const readiness = readFileSync(READINESS, 'utf8');
const readme = readFileSync(README, 'utf8');

/** One row per `| RR-nn | ... |` table line, in file order. */
function rows(): { id: string; cells: string[] }[] {
  return readiness
    .split('\n')
    .filter((line) => /^\|\s*RR-\d{2}\s*\|/.test(line))
    .map((line) => {
      const cells = line.split('|').slice(1, -1).map((cell) => cell.trim());
      return { id: cells[0], cells };
    });
}

describe('docs/RELEASE_READINESS.md', () => {
  it('carries every id from RR-01 to RR-33, each once', () => {
    const ids = rows().map((row) => row.id);
    const expected = Array.from(
      { length: LAST - FIRST + 1 },
      (_, index) => `RR-${String(index + FIRST).padStart(2, '0')}`,
    );
    expect(ids).toEqual(expected);
  });

  it('gives every row a state the doc defines', () => {
    for (const { id, cells } of rows()) {
      expect(STATES, `${id} has state "${cells[2]}"`).toContain(cells[2]);
    }
  });

  it('gives every row a proof longer than a placeholder', () => {
    for (const { id, cells } of rows()) {
      const proof = cells[3] ?? '';
      expect(proof.length, `${id} has no proof`).toBeGreaterThan(20);
      expect(PLACEHOLDERS.has(proof), `${id} proof is a placeholder`).toBe(false);
    }
  });

  it('defines the four states it uses', () => {
    for (const state of STATES) {
      expect(readiness, `the doc does not define ${state}`).toMatch(
        new RegExp(`\\*\\*States\\.\\*\\*[\\s\\S]*\`${state.replace('/', '\\/')}\``),
      );
    }
  });

  it('is linked from the README', () => {
    expect(readme).toMatch(/\[[^\]]*\]\(docs\/RELEASE_READINESS\.md\)/);
  });
});
