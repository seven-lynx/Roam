// analyze-bundle.mjs - summarize the esbuild metafile written by build.mjs
// Usage:
//   node analyze-bundle.mjs                  -> extension/dist/meta.json
//   node analyze-bundle.mjs --firefox        -> extension/dist-firefox/meta.json
//   node analyze-bundle.mjs --json           -> machine-readable summary
//   node analyze-bundle.mjs <meta.json>      -> explicit metafile path

import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function summarizeMetafile(metafile, { gzipFor } = {}) {
  const outputs = Object.entries(metafile.outputs ?? {})
    .filter(([file]) => !file.endsWith('.map'))
    .map(([file, out]) => {
      const bytes = out.bytes ?? 0;
      const gzipBytes = gzipFor ? gzipFor(basename(file)) : null;
      const inputs = Object.entries(out.inputs ?? {})
        .map(([input, info]) => ({ path: input, bytes: info.bytesInOutput ?? 0 }))
        .sort((a, b) => b.bytes - a.bytes);
      return { file: basename(file), bytes, gzipBytes, inputs };
    })
    .sort((a, b) => b.bytes - a.bytes);

  const total = outputs.reduce((sum, out) => sum + out.bytes, 0);
  const totalGzipBytes = outputs.reduce((sum, out) => sum + (out.gzipBytes ?? 0), 0);
  return { outputs, total, totalGzipBytes };
}

export function renderSummary(summary, metaPath) {
  const lines = [`Bundle size report: ${metaPath}`];
  for (const out of summary.outputs) {
    const share = summary.total > 0 ? ((out.bytes / summary.total) * 100).toFixed(1) : '0.0';
    const gzip = out.gzipBytes != null ? `, gzip ${formatBytes(out.gzipBytes)}` : '';
    lines.push(`  ${out.file.padEnd(16)} ${formatBytes(out.bytes).padStart(10)} (${share}%${gzip})`);
    for (const input of out.inputs.slice(0, 5)) {
      lines.push(`      ${formatBytes(input.bytes).padStart(9)}  ${input.path}`);
    }
    if (out.inputs.length > 5) {
      lines.push(`      ... ${out.inputs.length - 5} more inputs`);
    }
  }
  lines.push(`  ${'TOTAL'.padEnd(16)} ${formatBytes(summary.total).padStart(10)}`);
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const firefox = args.includes('--firefox');
  const explicit = args.find((arg) => !arg.startsWith('--'));
  const metaPath = explicit
    ? resolve(process.cwd(), explicit)
    : resolve(__dirname, firefox ? 'dist-firefox/meta.json' : 'dist/meta.json');

  if (!existsSync(metaPath)) {
    console.error(`[roam] metafile not found: ${metaPath} - run pnpm build first`);
    process.exit(1);
  }

  const metafile = JSON.parse(readFileSync(metaPath, 'utf8'));
  const dir = dirname(metaPath);
  const summary = summarizeMetafile(metafile, {
    gzipFor: (file) => {
      try {
        return gzipSync(readFileSync(resolve(dir, file))).length;
      } catch {
        // Output file absent (analysis from a copied metafile only): skip gzip.
        return null;
      }
    },
  });

  if (json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(renderSummary(summary, relative(process.cwd(), metaPath)));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
