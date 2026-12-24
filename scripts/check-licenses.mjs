#!/usr/bin/env node
// Dependency license inventory and policy check.
//
// `node scripts/check-licenses.mjs` reads the workspace dependency tree through
// pnpm's license resolver and writes docs/DEPENDENCY_LICENSES.md.
// `--check` builds the same document in memory and exits 1 when the committed
// copy is missing or stale, or when a dependency carries a license the policy
// below does not accept.
//
// The policy is the accepted SPDX expressions plus a short exception list.
// An exception names the license and the package, so the committed inventory
// keeps each gap visible instead of hiding it behind the allowlist.

import { execSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DOC_PATH = 'docs/DEPENDENCY_LICENSES.md';

export const APPROVED_LICENSES = Object.freeze([
  '(BSD-2-Clause OR MIT OR Apache-2.0)',
  '(MIT OR CC0-1.0)',
  '(MIT OR WTFPL)',
  '0BSD',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'CC-BY-4.0',
  'CC0-1.0',
  'FSL-1.1-MIT',
  'ISC',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'Python-2.0',
]);

// Packages whose manifest declares no license, or that carry a copyleft
// component. Each entry keeps the exact gap on the record; a match that
// disappears fails the check so an exception cannot outlive its package.
export const EXCEPTIONS = Object.freeze([
  Object.freeze({
    license: 'Unknown',
    package: '@splinetool/runtime',
    reason: 'package.json declares no license field',
  }),
  Object.freeze({
    license: 'Unknown',
    package: 'tszm',
    reason: 'package.json declares no license field',
  }),
  Object.freeze({
    license: 'Apache-2.0 AND LGPL-3.0-or-later',
    package: '@img/sharp-win32-x64',
    reason: 'LGPL component in the sharp platform binary',
  }),
]);

const USAGE = [
  'licenses  generate and check docs/DEPENDENCY_LICENSES.md',
  '',
  '  node scripts/check-licenses.mjs            write the inventory from pnpm licenses list --json',
  '  node scripts/check-licenses.mjs --check    exit 1 when it is stale, missing or outside policy',
];

function oneLine(error) {
  return String(error?.message ?? error).split(/\r?\n/)[0];
}

function today() {
  const now = new Date();
  const two = (value) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/**
 * The workspace dependency tree, grouped by license and sorted for stable bytes.
 * Each entry is `{ license, items: [{ name, versions }] }`.
 */
export function readLicenses(root = process.cwd()) {
  const raw = execSync('pnpm licenses list --json', {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`pnpm licenses list did not return JSON (${oneLine(error)})`);
  }
  const groups = [];
  for (const [license, entries] of Object.entries(parsed ?? {})) {
    if (!Array.isArray(entries)) continue;
    const items = [];
    for (const entry of entries) {
      const name = String(entry?.name ?? '').trim();
      if (name === '') continue;
      const versions = Array.isArray(entry?.versions)
        ? entry.versions.map((version) => String(version)).sort()
        : [];
      items.push({ name, versions });
    }
    items.sort((left, right) => left.name.localeCompare(right.name));
    groups.push({ license, items });
  }
  groups.sort((left, right) => left.license.localeCompare(right.license));
  return groups;
}

/** Every reason the tree is outside the policy, in a stable order. */
export function policyFindings(groups) {
  const findings = [];
  const used = new Set();
  for (const group of Array.isArray(groups) ? groups : []) {
    const license = String(group?.license ?? '');
    if (APPROVED_LICENSES.includes(license)) continue;
    for (const item of Array.isArray(group?.items) ? group.items : []) {
      const exception = EXCEPTIONS.find((entry) => entry.license === license && entry.package === item.name);
      if (exception !== undefined) {
        used.add(`${license}\u0000${item.name}`);
        continue;
      }
      findings.push(`${item.name} carries ${license}, which the policy does not allow`);
    }
  }
  for (const exception of EXCEPTIONS) {
    const key = `${exception.license}\u0000${exception.package}`;
    if (!used.has(key)) {
      findings.push(`exception for ${exception.package} (${exception.license}) matches no dependency; remove it`);
    }
  }
  return findings;
}

/** Read the committed inventory back into the same grouped shape. */
export function parseInventory(text) {
  const body = String(text).replace(/\r\n|\r/g, '\n');
  const summary = [];
  const fromDoc = new Map();
  let license = '';
  for (const line of body.split('\n')) {
    const row = /^\|\s*`([^`]+)`\s*\|\s*(\d+)\s*\|\s*$/.exec(line.trim());
    if (row !== null) {
      summary.push({ license: row[1], count: Number(row[2]) });
      continue;
    }
    const heading = /^### (.+?) \((\d+)\)\s*$/.exec(line);
    if (heading !== null) {
      license = heading[1];
      if (!fromDoc.has(license)) fromDoc.set(license, []);
      continue;
    }
    if (/^## /.test(line)) {
      license = '';
      continue;
    }
    const item = /^- `([^`]+)`\s*$/.exec(line);
    if (item !== null && license !== '') {
      const spec = item[1];
      const at = spec.lastIndexOf('@');
      const name = at > 0 ? spec.slice(0, at) : spec;
      const versions = at > 0 ? spec.slice(at + 1).split(',').map((version) => version.trim()).filter(Boolean) : [];
      fromDoc.get(license).push({ name, versions });
    }
  }
  return {
    summary,
    groups: [...fromDoc.entries()].map(([name, items]) => ({ license: name, items })),
  };
}

function renderBody(groups) {
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const lines = [];
  lines.push('Generated by `node scripts/check-licenses.mjs` from the workspace dependency tree. Do not edit by hand: run `node scripts/check-licenses.mjs` after a dependency changes, and `node scripts/check-licenses.mjs --check` fails when this file is stale or a license leaves the policy.');
  lines.push('');
  lines.push(`Total: ${total} package(s) across ${groups.length} license(s).`);
  lines.push('');
  lines.push('## Approved policy');
  lines.push('');
  lines.push(`Accepted licenses: ${APPROVED_LICENSES.map((license) => `\`${license}\``).join(', ')}.`);
  lines.push('');
  lines.push('Recorded exceptions:');
  lines.push('');
  for (const exception of EXCEPTIONS) {
    lines.push(`- \`${exception.package}\` - \`${exception.license}\`: ${exception.reason}`);
  }
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push('| License | Packages |');
  lines.push('| --- | --- |');
  for (const group of groups) {
    lines.push(`| \`${group.license}\` | ${group.items.length} |`);
  }
  lines.push('');
  lines.push('## Packages');
  for (const group of groups) {
    lines.push('');
    lines.push(`### ${group.license} (${group.items.length})`);
    lines.push('');
    for (const item of group.items) {
      lines.push(`- \`${item.name}@${item.versions.join(', ')}\``);
    }
  }
  lines.push('');
  return lines.join('\n');
}

/** The full page, with the date the generator last wrote it. */
export function renderDoc(groups, date = '') {
  return `# Dependency Licenses\n\n**Status:** current\n**Last Updated:** ${date}\n\n${renderBody(groups)}`;
}

/** Same page with the date line blanked, so a clean regeneration is not stale. */
function withoutDate(text) {
  return String(text).replace(/\r\n|\r/g, '\n').replace(/^\*\*Last Updated:\*\*.*$/m, '**Last Updated:**');
}

export function main(argv = [], { stdout = () => {}, stderr = () => {} } = {}, root = process.cwd()) {
  let check = false;
  for (const arg of argv) {
    if (arg === '--check') check = true;
    else if (arg === '--help' || arg === '-h') {
      for (const line of USAGE) stdout(line);
      return 0;
    } else {
      stderr(`check-licenses: not a flag: ${arg}`);
      return 2;
    }
  }
  let groups;
  try {
    groups = readLicenses(root);
  } catch (error) {
    stderr(`check-licenses: pnpm licenses list failed: ${oneLine(error)}`);
    return 2;
  }
  const findings = policyFindings(groups);
  for (const finding of findings) stderr(`policy: ${finding}`);
  const file = path.join(root, ...DOC_PATH.split('/'));
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const summary = `${total} package(s), ${groups.length} license(s)`;
  if (check) {
    if (!existsSync(file)) {
      stderr(`check-licenses: ${DOC_PATH} is missing; run node scripts/check-licenses.mjs`);
      return 1;
    }
    const existing = readFileSync(file, 'utf8');
    if (withoutDate(existing) !== withoutDate(renderDoc(groups, today()))) {
      stderr(`check-licenses: ${DOC_PATH} is stale; run node scripts/check-licenses.mjs`);
      return 1;
    }
  } else {
    const existing = existsSync(file) ? readFileSync(file, 'utf8') : '';
    const expected = renderDoc(groups, today());
    if (withoutDate(existing) === withoutDate(expected)) {
      stdout(`kept ${DOC_PATH} (${summary})`);
    } else {
      writeFileSync(file, expected, 'utf8');
      stdout(`wrote ${DOC_PATH} (${summary})`);
    }
  }
  if (findings.length > 0) return 1;
  stdout(`licenses ok: ${summary}`);
  return 0;
}

function isEntry(file) {
  if (typeof file !== 'string' || file === '') return false;
  try {
    const here = pathToFileURL(realpathSync(fileURLToPath(import.meta.url))).href;
    return pathToFileURL(realpathSync(file)).href === here;
  } catch {
    return false;
  }
}

if (isEntry(process.argv[1])) {
  process.exit(
    main(process.argv.slice(2), {
      stdout: (line) => process.stdout.write(`${line}\n`),
      stderr: (line) => process.stderr.write(`${line}\n`),
    }),
  );
}
