#!/usr/bin/env node
/**
 * Preflight for the E6 Firefox Sentry transport check, so the owner runs one
 * command before loading the extension in a real Firefox profile.
 *
 * Checks:
 *   - the root .env declares SUPABASE_URL, SUPABASE_ANON_KEY and SENTRY_DSN
 *     (presence only; values are never printed)
 *   - the Firefox build succeeds with --firefox --no-upload
 *   - extension/dist-firefox holds the gecko manifest with optional
 *     technicalAndInteraction, the three bundles with no removed stub markers,
 *     and a zip with no .js.map entries
 *
 * Prints the about:debugging walkthrough, the background console probe and the
 * Sentry filter for the Q1 event.
 *
 * Usage:
 *   node scripts/firefox-sentry-preflight.mjs [--no-build] [--root DIR]
 *   node scripts/firefox-sentry-preflight.mjs --self-test
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '..');
const REQUIRED_ENV = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SENTRY_DSN'];
const GECKO_ID = 'roam@roamtheweb.app';
const OPTIONAL_CATEGORY = 'technicalAndInteraction';
const STUB_MARKERS = /sentry-cdn|showReportDialog|rrweb/;
const BUNDLES = ['background.js', 'popup.js', 'callback.js'];
const PROBE = "setTimeout(() => { throw new Error('roam-q1-probe'); }, 0);";

function readText(file) {
  if (!existsSync(file)) return null;
  return readFileSync(file, 'utf8');
}

/** Keys with a non-empty value. Values are discarded here so no report can carry one. */
function envKeys(text) {
  const keys = new Set();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key !== '' && value !== '') keys.add(key);
  }
  return keys;
}

export function inspect(root) {
  const problems = [];
  const checks = [];

  const envText = readText(path.join(root, '.env'));
  if (envText === null) {
    problems.push('missing root .env');
  } else {
    const keys = envKeys(envText);
    for (const key of REQUIRED_ENV) {
      if (!keys.has(key)) problems.push(`root .env is missing ${key}`);
      else checks.push(`.env: ${key} present`);
    }
  }

  const dist = path.join(root, 'extension', 'dist-firefox');
  const manifestText = readText(path.join(dist, 'manifest.json'));
  if (manifestText === null) {
    problems.push('missing extension/dist-firefox/manifest.json (build first)');
  } else {
    let manifest = null;
    try {
      manifest = JSON.parse(manifestText);
    } catch {
      problems.push('extension/dist-firefox/manifest.json is not valid JSON');
    }
    if (manifest !== null) {
      const gecko = manifest?.browser_specific_settings?.gecko;
      if (gecko === undefined || gecko.id !== GECKO_ID) {
        problems.push(`manifest gecko.id is not ${GECKO_ID}`);
      } else {
        checks.push(`manifest: gecko.id ${GECKO_ID}`);
      }
      const perms = gecko?.data_collection_permissions;
      const optional = Array.isArray(perms?.optional) ? perms.optional : [];
      const required = Array.isArray(perms?.required) ? perms.required : [];
      if (!optional.includes(OPTIONAL_CATEGORY)) {
        problems.push(`manifest optional data_collection_permissions is missing ${OPTIONAL_CATEGORY}`);
      } else {
        checks.push(`manifest: ${OPTIONAL_CATEGORY} is optional`);
      }
      if (required.includes(OPTIONAL_CATEGORY)) {
        problems.push(`manifest required data_collection_permissions includes ${OPTIONAL_CATEGORY}`);
      }
      const scripts = manifest?.background?.scripts;
      if (!Array.isArray(scripts) || !scripts.includes('background.js')) {
        problems.push('manifest background.scripts is missing background.js');
      } else {
        checks.push('manifest: background.scripts present');
      }
    }
  }

  for (const name of BUNDLES) {
    const text = readText(path.join(dist, name));
    if (text === null) {
      problems.push(`missing extension/dist-firefox/${name}`);
      continue;
    }
    if (STUB_MARKERS.test(text)) {
      problems.push(`extension/dist-firefox/${name} carries a removed Sentry stub marker`);
    }
    checks.push(`bundle: ${name} present`);
  }

  const zipPath = path.join(dist, 'roam-extension-firefox.zip');
  if (!existsSync(zipPath)) {
    problems.push('missing extension/dist-firefox/roam-extension-firefox.zip');
  } else {
    const raw = readFileSync(zipPath).toString('latin1');
    if (raw.includes('.js.map')) {
      problems.push('extension/dist-firefox/roam-extension-firefox.zip carries a .js.map entry');
    } else {
      checks.push('zip: no source maps');
    }
  }

  return { checks, problems };
}

export function formatReport(result) {
  const lines = [];
  lines.push('E6 Q1 preflight - Firefox Sentry transport');
  for (const check of result.checks) lines.push(`  ok   ${check}`);
  for (const problem of result.problems) lines.push(`  FAIL ${problem}`);
  lines.push('');
  if (result.problems.length === 0) {
    lines.push('PREFLIGHT OK: load the artifact and run the walkthrough.');
  } else {
    lines.push(`PREFLIGHT FAILED: ${result.problems.length} prerequisite(s) missing.`);
  }
  lines.push('Owner steps:');
  lines.push('  1. Firefox: about:debugging#/runtime/this-firefox -> This Firefox -> Load Temporary Add-on..., select extension/dist-firefox/manifest.json.');
  lines.push('  2. Open the Roam popup. If the SEND ERROR REPORTS? card appears, leave the Send error reports toggle on and press Save choice; approve the Firefox prompt for technicalAndInteraction.');
  lines.push('     If no card appears, open Settings > Privacy and turn Send error reports on.');
  lines.push('  3. In about:debugging click Inspect on Roam, open the Console, and run:');
  lines.push(`       ${PROBE}`);
  lines.push('  4. Wait up to 60 s, then in Sentry project roam-extension (org 7-lynx) search the message roam-q1-probe with tag dist:firefox.');
  lines.push('  5. Paste the event id or URL into the 03-ext/07-e6-owner session log.');
  lines.push('  6. If nothing arrives, read the background Network tab first: a CORS/transport failure means adding https://*.ingest.sentry.io/* to host_permissions with the E.4 permissions-table row and a test, with owner sign-off.');
  return lines.join('\n');
}

function asciiSafe(text) {
  return text.replace(/[^\x09\x0A\x0D\x20-\x7E]/g, '?');
}

function runBuild(root) {
  const args = ['-C', 'extension', 'build', '--', '--firefox', '--no-upload'];
  const command = `pnpm ${args.join(' ')}`;
  const result =
    process.platform === 'win32'
      ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', command], {
          cwd: root,
          encoding: 'utf8',
        })
      : spawnSync('pnpm', args, { cwd: root, encoding: 'utf8' });
  const joined = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const tail = asciiSafe(joined)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '')
    .slice(-6);
  if (result.error) {
    return { ok: false, lines: [`could not run pnpm: ${result.error.message}`] };
  }
  if (result.status !== 0) {
    return { ok: false, lines: [`${command} exited ${result.status ?? 'no status'}`, ...tail] };
  }
  return { ok: true, lines: [`${command}: exit 0`, ...tail] };
}

function fixture(overrides = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'roam-e6-preflight-'));
  const manifest = overrides.manifest ?? {
    manifest_version: 3,
    browser_specific_settings: {
      gecko: {
        id: GECKO_ID,
        data_collection_permissions: {
          required: ['browsingActivity'],
          optional: [OPTIONAL_CATEGORY],
        },
      },
    },
    background: { scripts: ['background.js'], type: 'module' },
  };
  const files = {
    '.env':
      overrides.env ??
      'SUPABASE_URL=https://example.invalid\nSUPABASE_ANON_KEY=fixture-anon-key-placeholder\nSENTRY_DSN=https://public@example.invalid/1\n',
    'extension/dist-firefox/manifest.json':
      overrides.manifestText ?? JSON.stringify(manifest, null, 2),
    'extension/dist-firefox/background.js': overrides.background ?? "console.log('background ok');\n",
    'extension/dist-firefox/popup.js': overrides.popup ?? "console.log('popup ok');\n",
    'extension/dist-firefox/callback.js': overrides.callback ?? "console.log('callback ok');\n",
    'extension/dist-firefox/roam-extension-firefox.zip': overrides.zip ?? 'PK\u0003\u0004fixture-zip-bytes\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    if (text === null) continue;
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text, 'utf8');
  }
  return root;
}

function selfTest() {
  const cases = [];
  const check = (name, root, fn) => {
    try {
      const result = inspect(root);
      const report = formatReport(result);
      fn(result, report);
      cases.push(name);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };
  const secret = 'fixture-secret-value-1234567890';

  check('complete tree passes', fixture(), (result, report) => {
    if (result.problems.length !== 0) {
      throw new Error(`expected no problems, got ${result.problems.join('; ')}`);
    }
    if (!report.includes('PREFLIGHT OK')) throw new Error('report missing PREFLIGHT OK');
    if (!report.includes('about:debugging')) throw new Error('report missing the about:debugging step');
    if (!report.includes('roam-q1-probe')) throw new Error('report missing the console probe');
    if (!report.includes('dist:firefox')) throw new Error('report missing the Sentry filter');
  });

  check(
    'missing SENTRY_DSN fails and values stay hidden',
    fixture({
      env: `SUPABASE_URL=https://example.invalid\nSUPABASE_ANON_KEY=${secret}\n`,
    }),
    (result, report) => {
      if (!result.problems.join('; ').includes('SENTRY_DSN')) {
        throw new Error('expected the missing SENTRY_DSN problem');
      }
      if (report.includes(secret)) throw new Error('report printed an env value');
    },
  );

  check(
    'stub marker in a bundle fails',
    fixture({ background: "console.log('rrweb stub');\n" }),
    (result) => {
      if (!result.problems.join('; ').includes('stub marker')) {
        throw new Error('expected the stub marker problem');
      }
    },
  );

  check(
    'missing optional permission fails',
    fixture({
      manifest: {
        browser_specific_settings: {
          gecko: {
            id: GECKO_ID,
            data_collection_permissions: {
              required: ['browsingActivity'],
              optional: ['browsingActivity'],
            },
          },
        },
        background: { scripts: ['background.js'] },
      },
    }),
    (result) => {
      if (!result.problems.join('; ').includes(OPTIONAL_CATEGORY)) {
        throw new Error('expected the missing optional permission problem');
      }
    },
  );

  check(
    'zip carrying a source map fails',
    fixture({ zip: 'PK\u0003\u0004background.js.map\n' }),
    (result) => {
      if (!result.problems.join('; ').includes('.js.map')) {
        throw new Error('expected the zip source map problem');
      }
    },
  );

  check('unreadable manifest fails', fixture({ manifestText: '{' }), (result) => {
    if (!result.problems.join('; ').includes('not valid JSON')) {
      throw new Error('expected the invalid manifest problem');
    }
  });

  console.log(`preflight self-test: ${cases.length} cases ok`);
}

function usage() {
  return [
    'Usage: node scripts/firefox-sentry-preflight.mjs [--no-build] [--root DIR]',
    '  --no-build   inspect the existing dist-firefox without rebuilding it',
    '  --root DIR   inspect another checkout (default: the repo root)',
    '  --self-test  run the fixture cases instead of inspecting the tree',
  ].join('\n');
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage());
    return 0;
  }
  if (args.includes('--self-test')) {
    selfTest();
    return 0;
  }
  let root = REPO_ROOT;
  const at = args.indexOf('--root');
  if (at !== -1) {
    const value = args[at + 1];
    if (value === undefined || value.startsWith('--')) {
      console.error('--root needs a directory');
      return 2;
    }
    root = path.resolve(value);
  }
  const noBuild = args.includes('--no-build');
  let buildLines = [];
  if (!noBuild) {
    const build = runBuild(root);
    buildLines = build.lines;
    if (!build.ok) {
      console.log(asciiSafe(buildLines.join('\n')));
      return 1;
    }
  }
  const result = inspect(root);
  const report = formatReport(result);
  console.log([...buildLines, report].join('\n'));
  return result.problems.length === 0 ? 0 : 1;
}

const invoked = process.argv[1] === undefined ? '' : path.resolve(process.argv[1]);
if (invoked === SCRIPT_PATH) {
  process.exitCode = main(process.argv);
}
