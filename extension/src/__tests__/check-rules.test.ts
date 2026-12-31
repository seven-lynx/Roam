// tests/check-rules.test.ts
//
// Vitest unit tests for scripts/check-rules.mjs.
// Verifies the rule engine catches the known footguns from RUNBOOK.md and
// honors the allowlist.
//
// Run: cd extension && pnpm vitest run src/__tests__/check-rules.test.ts

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, readFileSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

/** Writes the adaptive icon XML pair both launchers share. */
function writeAdaptiveXml(res: string, foreground = 'ic_launcher_logo'): void {
  const body = `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@drawable/ic_launcher_background" />\n    <foreground android:drawable="@drawable/${foreground}" />\n</adaptive-icon>\n`;
  mkdirSync(join(res, 'mipmap-anydpi-v26'), { recursive: true });
  for (const name of ['ic_launcher.xml', 'ic_launcher_round.xml']) {
    writeFileSync(join(res, 'mipmap-anydpi-v26', name), body);
  }
}

const SCRIPT_PATH = join(__dirname, '..', '..', '..', 'scripts', 'check-rules.mjs');

// The icon rule's own generator, so a fixture can prove R21 both ways without
// thirteen committed bitmaps. Loaded once at module scope; it writes nothing on
// import.
const ICON_CHECK_URL = new URL('file://' + join(__dirname, '..', '..', '..', 'scripts', 'android-icon-check.mjs').replace(/\\/g, '/')).href;
let tinyPng: (size?: number) => Buffer;

// Built by concatenation so the `${{ ... }}` sequence survives TypeScript's
// template-literal parser unchanged.
const TOKEN_REF = '$' + '{{ secrets.SENTRY_AUTH_TOKEN }}';

interface ScriptResult {
  status: number;
  stdout: string;
  stderr: string;
}

function runScript(cwd: string): ScriptResult {
  const result = spawnSync('node', [SCRIPT_PATH], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 50 * 1024 * 1024,
  });
  return {
    status: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

describe('check-rules.mjs', () => {
  let workDir: string;
  let originalCwd: string;

  beforeAll(() => {
    originalCwd = process.cwd();
  });

  beforeAll(async () => {
    const mod = await import(ICON_CHECK_URL);
    tinyPng = mod.tinyPng;
  });

  beforeEach(() => {
    // Each test gets a fresh tmpdir so files don't bleed between tests.
    workDir = mkdtempSync(join(tmpdir(), 'roam-rules-test-'));
    // The scanner asks git which files it would commit. Without a repository
    // of its own the fixture inherits whatever repo encloses the temp
    // directory (an empty file list here), so no source file is ever scanned.
    execFileSync('git', ['init', '-q'], { cwd: workDir });
    // R19 reads the committed dependency license inventory, which a bare
    // fixture directory does not have: every case would fail on R19 before it
    // reached the rule it names. Copy the real inventory so each test proves
    // its own rule.
    mkdirSync(join(workDir, 'docs'), { recursive: true });
    copyFileSync(
      join(__dirname, '..', '..', '..', 'docs', 'DEPENDENCY_LICENSES.md'),
      join(workDir, 'docs', 'DEPENDENCY_LICENSES.md'),
    );
  });

  afterEach(() => {
    if (workDir) {
      try { rmSync(workDir, { recursive: true, force: true }); } catch {}
      workDir = '';
    }
  });

  afterAll(() => {
    process.chdir(originalCwd);
  });

  it('passes a clean directory', () => {
    process.chdir(workDir);
    const result = runScript(workDir);
    // The rules script returns 0 if no errors (warnings are OK).
    expect(result.status).toBe(0);
  });

  it('fails on a hardcoded secret prefix', () => {
    process.chdir(workDir);
    writeFileSync(join(workDir, 'leaked.ts'), `const key = "sntryu_abc123def456ghi789jkl012mno";\n`);
    const result = runScript(workDir);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/R3/);
  });

  it('fails on a provenance note', () => {
    process.chdir(workDir);
    writeFileSync(join(workDir, 'code.ts'), `// prompted by ticket ROAM-123.\nconst x = 1;\n`);
    const result = runScript(workDir);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/R2/);
  });

  it('fails on a tool-suffixed provenance note', () => {
    process.chdir(workDir);
    writeFileSync(join(workDir, 'desk.ts'), `// Desk art is GPT-generated.\nconst x = 1;\n`);
    const result = runScript(workDir);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/R2/);
  });

  it('fails on `as any`', () => {
    process.chdir(workDir);
    writeFileSync(join(workDir, 'cast.ts'), `const x = something as any;\n`);
    const result = runScript(workDir);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/R9/);
  });

  it('honors the allowlist file', () => {
    process.chdir(workDir);
    writeFileSync(join(workDir, 'allowed.ts'), `const x = something as any;\n`);
    // mkdirSync must run before writeFileSync for the scripts/ directory.
    mkdirSync(join(workDir, 'scripts'), { recursive: true });
    writeFileSync(join(workDir, 'scripts', '.rules-allowlist'), `R9: allowed.ts\n`);
    const result = runScript(workDir);
    expect(result.status).toBe(0);
  });

  it('fails on .skip migration in active directory', () => {
    process.chdir(workDir);
    mkdirSync(join(workDir, 'supabase', 'migrations'), { recursive: true });
    writeFileSync(join(workDir, 'supabase', 'migrations', '20260101000000_test.sql.skip'), '-- skipped\n');
    const result = runScript(workDir);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/R4/);
  });

  it('fails on duplicate component filenames', () => {
    process.chdir(workDir);
    mkdirSync(join(workDir, 'web', 'src', 'components'), { recursive: true });
    mkdirSync(join(workDir, 'web', 'src', 'app', 'foo'), { recursive: true });
    writeFileSync(join(workDir, 'web', 'src', 'components', 'Both.tsx'), 'export const x = 1;\n');
    writeFileSync(join(workDir, 'web', 'src', 'app', 'foo', 'Both.tsx'), 'export const x = 2;\n');
    const result = runScript(workDir);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/R5/);
  });

  it('fails on proxy.ts presence', () => {
    process.chdir(workDir);
    mkdirSync(join(workDir, 'web', 'src'), { recursive: true });
    writeFileSync(join(workDir, 'web', 'src', 'proxy.ts'), 'export async function proxy() {}\n');
    const result = runScript(workDir);
    expect(result.status).toBe(1);
    expect(result.stdout + result.stderr).toMatch(/R6/);
  });

  describe('R21 - the Android launcher icon set is complete', () => {
    function writeIconSet(override: { density?: string; size?: number } = {}): void {
      const res = join(workDir, 'android', 'app', 'src', 'main', 'res');
      const densities: Record<string, number> = {
        mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192,
      };
      for (const [density, px] of Object.entries(densities)) {
        mkdirSync(join(res, `mipmap-${density}`), { recursive: true });
        const size = override.density === density ? (override.size ?? px) : px;
        for (const name of ['ic_launcher.png', 'ic_launcher_round.png']) {
          writeFileSync(join(res, `mipmap-${density}`, name), tinyPng(size));
        }
      }
      mkdirSync(join(res, 'drawable'), { recursive: true });
      writeFileSync(join(res, 'drawable', 'ic_launcher_logo.png'), tinyPng(432));
      writeFileSync(
        join(res, 'drawable', 'ic_launcher_background.xml'),
        '<?xml version="1.0" encoding="utf-8"?>\n<shape xmlns:android="http://schemas.android.com/apk/res/android">\n    <solid android:color="#E5D5B7" />\n</shape>',
      );
      const adaptive = '<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@drawable/ic_launcher_background" />\n    <foreground android:drawable="@drawable/ic_launcher_logo" />\n</adaptive-icon>\n';
      writeAdaptiveXml(res);
      mkdirSync(join(workDir, 'android', 'app', 'src', 'main', 'ic_launcher'), { recursive: true });
      writeFileSync(
        join(workDir, 'android', 'app', 'src', 'main', 'ic_launcher', 'play-store-icon-512.png'),
        tinyPng(512),
      );
    }

    it('passes a complete icon set', () => {
      process.chdir(workDir);
      writeIconSet();
      const result = runScript(workDir);
      // Other rules a bare fixture cannot satisfy may still fire; R21 must not.
      expect(result.stdout + result.stderr).not.toMatch(/R21/);
    });

    it('fails on a bitmap at the wrong size for its density', () => {
      process.chdir(workDir);
      writeIconSet({ density: 'mdpi', size: 72 });
      const result = runScript(workDir);
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/R21/);
      expect(result.stdout + result.stderr).toMatch(/72x72, expected 48x48/);
    });

    it('fails when the adaptive background is not the parchment', () => {
      process.chdir(workDir);
      writeIconSet();
      writeFileSync(
        join(workDir, 'android', 'app', 'src', 'main', 'res', 'drawable', 'ic_launcher_background.xml'),
        '<?xml version="1.0" encoding="utf-8"?>\n<shape xmlns:android="http://schemas.android.com/apk/res/android">\n    <solid android:color="#111827" />\n</shape>',
      );
      const result = runScript(workDir);
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/R21/);
    });
    it('fails when the adaptive XML points at a missing drawable', () => {
      process.chdir(workDir);
      writeIconSet();
      writeAdaptiveXml(join(workDir, 'android', 'app', 'src', 'main', 'res'), 'ic_launcher_missing');
      const result = runScript(workDir);
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/R21/);
      expect(result.stdout + result.stderr).toMatch(/ic_launcher_missing/);
    });
  });

  describe('R20 - Sentry token stays off pull_request runs', () => {
    function writeWorkflow(body: string): void {
      mkdirSync(join(workDir, '.github', 'workflows'), { recursive: true });
      writeFileSync(join(workDir, '.github', 'workflows', 'sample.yml'), body);
    }

    it('fails when the token is wired into a step that can run on pull_request', () => {
      process.chdir(workDir);
      writeWorkflow([
        'on:',
        '  pull_request:',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Build extension',
        '        run: pnpm build',
        '        env:',
        `          SENTRY_AUTH_TOKEN: ${TOKEN_REF}`,
        '',
      ].join('\n'));

      const result = runScript(workDir);
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/R20/);
    });

    it('passes when the token step is guarded against pull_request', () => {
      process.chdir(workDir);
      writeWorkflow([
        'on:',
        '  pull_request:',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Build extension',
        '        if: github.event_name != \'pull_request\'',
        '        run: pnpm build',
        '        env:',
        `          SENTRY_AUTH_TOKEN: ${TOKEN_REF}`,
        '',
      ].join('\n'));

      const result = runScript(workDir);
      expect(result.status).toBe(0);
    });

    it('passes when the whole job is push-only', () => {
      process.chdir(workDir);
      writeWorkflow([
        'on:',
        '  pull_request:',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    if: github.event_name == \'push\'',
        '    steps:',
        '      - name: Build extension',
        '        run: pnpm build',
        '        env:',
        `          SENTRY_AUTH_TOKEN: ${TOKEN_REF}`,
        '',
      ].join('\n'));

      const result = runScript(workDir);
      expect(result.status).toBe(0);
    });

    it('passes when the workflow never runs on pull_request', () => {
      process.chdir(workDir);
      writeWorkflow([
        'on:',
        '  workflow_dispatch:',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Build extension',
        '        run: pnpm build',
        '        env:',
        `          SENTRY_AUTH_TOKEN: ${TOKEN_REF}`,
        '',
      ].join('\n'));

      const result = runScript(workDir);
      expect(result.status).toBe(0);
    });

    it('fails when a mixed guard can still run on pull_request', () => {
      process.chdir(workDir);
      writeWorkflow([
        'on:',
        '  pull_request:',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Build extension',
        '        if: github.event_name == \'push\' || github.event_name == \'pull_request\'',
        '        run: pnpm build',
        '        env:',
        `          SENTRY_AUTH_TOKEN: ${TOKEN_REF}`,
        '',
      ].join('\n'));

      const result = runScript(workDir);
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/R20/);
    });

    // Adding `push.tags` so a release builds the store pack does not make the
    // workflow any less reachable from a pull_request. A guard on the tag ref
    // is true only on the tag run, so it proves nothing about the PR run.
    it('fails when a tag trigger is the only guard on the token step', () => {
      process.chdir(workDir);
      writeWorkflow([
        'on:',
        '  push:',
        '    tags: [\'v*\']',
        '  pull_request:',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    steps:',
        '      - name: Build extension',
        '        if: startsWith(github.ref, \'refs/tags/v\')',
        '        run: pnpm build',
        '        env:',
        `          SENTRY_AUTH_TOKEN: ${TOKEN_REF}`,
        '',
      ].join('\n'));

      const result = runScript(workDir);
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).toMatch(/R20/);
    });

    it('passes when the token step keeps its pull_request guard beside a tag trigger', () => {
      process.chdir(workDir);
      writeWorkflow([
        'on:',
        '  push:',
        '    tags: [\'v*\']',
        '  pull_request:',
        'jobs:',
        '  build:',
        '    runs-on: ubuntu-latest',
        '    if: startsWith(github.ref, \'refs/tags/v\')',
        '    steps:',
        '      - name: Build extension',
        '        if: github.event_name != \'pull_request\'',
        '        run: pnpm build',
        '        env:',
        `          SENTRY_AUTH_TOKEN: ${TOKEN_REF}`,
        '',
      ].join('\n'));

      const result = runScript(workDir);
      expect(result.status).toBe(0);
    });
  });

  describe('ci.yml - release tags build the store pack', () => {
    const CI_PATH = join(__dirname, '..', '..', '..', '.github', 'workflows', 'ci.yml');

    it('starts on a v* tag, keeps the guard, and has one token reference', () => {
      const ci = readFileSync(CI_PATH, 'utf8');

      // The release tag is vX.Y.Z (release-management skill), so `v*`.
      expect(ci).toMatch(/^\s+tags:\s*\['v\*'\]$/m);
      // Some job must accept a tag ref, or the trigger starts nothing that ships.
      expect(ci).toMatch(/refs\/tags\/v/);
      // The secret is wired once, in the step whose own `if:` excludes PR runs.
      expect(ci.match(/secrets\.SENTRY_AUTH_TOKEN/g) ?? []).toHaveLength(1);
      expect(ci).toMatch(/^\s+if: github\.event_name != 'pull_request'$/m);
    });
  });
});