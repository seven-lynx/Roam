// build.mjs — esbuild pipeline for the Roam browser extension
// Usage:
//   node build.mjs             → single production build (Chrome)
//   node build.mjs --firefox   → single production build (Firefox)
//   node build.mjs --watch     → watch mode for development (Chrome)
//   node build.mjs --no-upload → production build (Chrome), source maps stay local

import * as esbuild from 'esbuild';
import { sentryEsbuildPlugin } from '@sentry/esbuild-plugin';
import { copyFileSync, mkdirSync, readFileSync, createWriteStream, readdirSync, rmSync, writeFileSync } from 'fs';
import { resolve, dirname, relative } from 'path';
import { fileURLToPath } from 'url';
import archiver from 'archiver';

const __dirname = dirname(fileURLToPath(import.meta.url));
const watch = process.argv.includes('--watch');
const firefox = process.argv.includes('--firefox');
const noUpload = process.argv.includes('--no-upload');

// ── Load env vars from root .env ────────────────────────────────────────────
function loadRootEnv() {
  try {
    const raw = readFileSync(resolve(__dirname, '../.env'), 'utf8');
    return Object.fromEntries(
      raw.split(/\r?\n/)
        .filter(line => /^[A-Z0-9_]+=/.test(line))
        .map(line => {
          const idx = line.indexOf('=');
          const key = line.slice(0, idx);
          const val = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
          return [key, val];
        })
    );
  } catch {
    return {};
  }
}
const env = loadRootEnv();

const supabaseUrl = env.SUPABASE_URL || process.env.SUPABASE_URL;
const supabaseAnonKey = env.SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;
if (!supabaseUrl || !supabaseAnonKey) {
  console.error('[roam] ERROR: SUPABASE_URL and SUPABASE_ANON_KEY must be set in the root .env');
  process.exit(1);
}

const outdir = resolve(__dirname, firefox ? 'dist-firefox' : 'dist');
// Start from an empty outdir. Without this, a file left by a previous build survives the
// rebuild and the loaded bundle can disagree with the manifest beside it (issue #105).
rmSync(outdir, { recursive: true, force: true });
mkdirSync(outdir, { recursive: true });

// Copy static files that don't need bundling
function copyStatics() {
  const manifestSrc = firefox ? 'manifest.firefox.json' : 'manifest.json';
  copyFileSync(resolve(__dirname, manifestSrc),               resolve(outdir, 'manifest.json'));
  copyFileSync(resolve(__dirname, 'src/popup/popup.html'),     resolve(outdir, 'popup.html'));
  copyFileSync(resolve(__dirname, 'src/popup/popup.css'),      resolve(outdir, 'popup.css'));
  copyFileSync(resolve(__dirname, 'src/theme.css'),            resolve(outdir, 'theme.css'));
  copyFileSync(resolve(__dirname, 'src/callback/callback.html'), resolve(outdir, 'callback.html'));
  for (const size of [16, 32, 48, 128]) {
    copyFileSync(
      resolve(__dirname, `icons/icon-${size}.png`),
      resolve(outdir, `icon-${size}.png`)
    );
  }
  // Bundled ROAM-OS faces, copied flat so theme.css can reference them by bare
  // filename and createZip()'s flat-file sweep picks them up unchanged.
  for (const font of ['space-grotesk.ttf', 'ibm-plex-mono-regular.ttf', 'ibm-plex-mono-medium.ttf']) {
    copyFileSync(resolve(__dirname, `fonts/${font}`), resolve(outdir, font));
  }
}

// Create a zip file from the dist folder for store submission
function createZip() {
  return new Promise((promiseResolve, reject) => {
    const zipPath = resolve(outdir, firefox ? 'roam-extension-firefox.zip' : 'roam-extension.zip');
    const output = createWriteStream(zipPath);
    const archive = archiver('zip', { zlib: { level: 9 } });

    output.on('close', () => {
      const zipName = firefox ? 'roam-extension-firefox.zip' : 'roam-extension.zip';
      console.log(`[roam] Zip archive created: ${zipName} (${archive.pointer()} bytes)`);
      promiseResolve();
    });

    archive.on('error', (err) => {
      reject(err);
    });

    output.on('error', (err) => {
      reject(err);
    });

    archive.pipe(output);

    // Add all files from dist except the zip file itself and the source maps.
    // Maps are only meaningful in Sentry: the AMO package must not carry them
    // (issue #163). Excluding them here instead of leaning on the upload plugin's
    // `filesToDeleteAfterUpload` also covers a build with no SENTRY_AUTH_TOKEN,
    // where that deletion never runs.
    // meta.json feeds analyze-bundle.mjs and is not part of the store package.
    const files = readdirSync(outdir).filter(f => !f.endsWith('.zip') && !f.endsWith('.map') && f !== 'meta.json');
    for (const file of files) {
      const filePath = resolve(outdir, file);
      archive.file(filePath, { name: file });
    }

    archive.finalize();
  });
}

const sentryDsn = env.SENTRY_DSN ?? '';
const sentryAuthToken = env.SENTRY_AUTH_TOKEN ?? '';
const sentryOrg = env.SENTRY_ORG ?? '7-lynx';
const sentryProject = env.SENTRY_PROJECT ?? 'roam-extension';

// Derive a release identifier from package.json version + git SHA (best-effort)
let sentryRelease = 'unknown';
try {
  const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'));
  sentryRelease = pkg.version ?? 'unknown';
} catch { /* ignore */ }

// Firefox used to be built against a no-op Sentry stub (sentryFirefoxStubPlugin),
// because a reviewer objected to the `innerHTML` in the SDK's rrweb and ContextLines
// integrations. lib/sentry.ts now imports the SDK by name, sets
// `defaultIntegrations: false` and installs exactly three integrations that neither
// of those two belong to, so the objection no longer applies and the stub is gone
// (issue #141, EXT segment E6).

const sharedConfig = {
  bundle: true,
  minify: !watch,
  sourcemap: true,
  target: firefox ? ['firefox121'] : ['chrome120'],
  define: {
    'process.env.NODE_ENV': watch ? '"development"' : '"production"',
    '__SUPABASE_URL__': JSON.stringify(supabaseUrl),
    '__SUPABASE_ANON_KEY__': JSON.stringify(supabaseAnonKey),
    '__SENTRY_DSN__': JSON.stringify(sentryDsn),
    '__ENVIRONMENT__': watch ? '"development"' : '"production"',
    '__SENTRY_RELEASE__': JSON.stringify(sentryRelease),
    // Same value, but readable at runtime: the popup compares its own with the worker's
    // to detect a service worker left behind by a previous build (issue #105).
    '__EXTENSION_VERSION__': JSON.stringify(sentryRelease),
    // Build target: lib/sentry-config.ts tags events with it and uses it as Sentry's `dist`.
    '__PLATFORM__': JSON.stringify(firefox ? 'firefox' : 'chrome'),
  },
};

const entryPoints = [
  { in: resolve(__dirname, 'src/popup/popup.ts'), out: 'popup' },
  { in: resolve(__dirname, 'src/background/background.ts'), out: 'background' },
  { in: resolve(__dirname, 'src/callback/callback.ts'), out: 'callback' },
];

if (watch) {
  const contexts = await Promise.all(
    entryPoints.map(({ in: entryPoint, out: name }) =>
      esbuild.context({
        ...sharedConfig,
        entryPoints: [entryPoint],
        outfile: resolve(outdir, name + '.js'),
        format: 'iife',
      })
    )
  );

  copyStatics();
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log('[roam] Watching for changes… (Ctrl+C to stop)');
} else {
  // Uploading is all-or-nothing and writes to the release named in package.json, so a
  // local build with a real token would publish source maps for uncommitted code over
  // the shipped release. --no-upload keeps a verification build local.
  const canUploadMaps = sentryDsn && sentryAuthToken && !noUpload;
  if (!sentryAuthToken) {
    console.warn('[roam] SENTRY_AUTH_TOKEN not set — source maps will NOT be uploaded to Sentry.');
  } else if (noUpload) {
    console.log('[roam] --no-upload — source maps will NOT be uploaded to Sentry.');
  }

  const buildPlugins = [];
  const outName = firefox ? 'dist-firefox' : 'dist';
  if (canUploadMaps) {
    buildPlugins.push(
      sentryEsbuildPlugin({
        authToken: sentryAuthToken,
        org: sentryOrg,
        project: sentryProject,
        // Chrome and Firefox ship different bundles under one version, so the
        // dist tag keeps their source maps apart in Sentry (D8).
        release: {
          name: sentryRelease,
          dist: firefox ? 'firefox' : 'chrome',
          setCommits: { auto: true },
        },
        telemetry: false,
        sourcemaps: {
          assets: [`./${outName}/*.js`, `./${outName}/*.js.map`],
          filesToDeleteAfterUpload: [`./${outName}/*.js.map`],
        },
      }),
    );
  }

  const result = await esbuild.build({
    ...sharedConfig,
    plugins: buildPlugins,
    entryPoints,
    outdir,
    format: 'iife',
    metafile: true,
  });
  if (result.metafile) {
    writeFileSync(resolve(outdir, 'meta.json'), JSON.stringify(result.metafile));
  }
  copyStatics();
  try {
    await createZip();
  } catch (err) {
    console.error('[roam] Error creating zip file:', err);
    process.exit(1);
  }
  // The resolved directory, not a constant: a `--firefox` build writes dist-firefox/
  // and used to announce dist/ (issue #143).
  console.log(`[roam] Build complete → ${relative(__dirname, outdir)}/`);
  console.log(`[roam] Release tag: ${sentryRelease}`);
}