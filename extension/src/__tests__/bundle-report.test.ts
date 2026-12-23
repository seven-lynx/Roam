// Tests for extension/analyze-bundle.mjs (AUDIT.3).

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const SCRIPT_PATH = join(__dirname, '..', '..', 'analyze-bundle.mjs');

const METAFILE = {
  outputs: {
    'dist/background.js': {
      bytes: 5000,
      inputs: {
        'src/background/background.ts': { bytesInOutput: 3000 },
        'node_modules/pkg/index.js': { bytesInOutput: 2000 },
      },
    },
    'dist/background.js.map': {
      bytes: 90000,
      inputs: {},
    },
    'dist/popup.js': {
      bytes: 1200,
      inputs: {
        'src/popup/popup.ts': { bytesInOutput: 1200 },
      },
    },
  },
};

describe('analyze-bundle.mjs', () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(join(tmpdir(), 'roam-bundle-test-'));
    writeFileSync(join(workDir, 'meta.json'), JSON.stringify(METAFILE));
    writeFileSync(join(workDir, 'background.js'), 'console.log("background");');
    writeFileSync(join(workDir, 'popup.js'), 'console.log("popup");');
  });

  afterEach(() => {
    try {
      rmSync(workDir, { recursive: true, force: true });
    } catch {
      // Best-effort cleanup of the temp dir.
    }
  });

  it('reports shipped outputs without source maps, largest first', () => {
    const res = spawnSync('node', [SCRIPT_PATH, join(workDir, 'meta.json'), '--json'], {
      encoding: 'utf8',
    });
    expect(res.status).toBe(0);
    const summary = JSON.parse(res.stdout);

    expect(summary.outputs.map((o: { file: string }) => o.file)).toEqual([
      'background.js',
      'popup.js',
    ]);
    expect(summary.total).toBe(6200);
    expect(summary.outputs[0].inputs[0]).toEqual({
      path: 'src/background/background.ts',
      bytes: 3000,
    });
    expect(summary.outputs[0].gzipBytes).toBeGreaterThan(0);
  });

  it('renders a human-readable table', () => {
    const res = spawnSync('node', [SCRIPT_PATH, join(workDir, 'meta.json')], {
      encoding: 'utf8',
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('Bundle size report:');
    expect(res.stdout).toContain('background.js');
    expect(res.stdout).toContain('TOTAL');
    expect(res.stdout).not.toContain('.map');
  });

  it('fails clearly when the metafile is missing', () => {
    const res = spawnSync('node', [SCRIPT_PATH, join(workDir, 'nope.json')], {
      encoding: 'utf8',
    });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain('metafile not found');
  });
});
