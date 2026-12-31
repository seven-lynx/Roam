#!/usr/bin/env node
// android-icon-check.mjs
//
// Guards the Android launcher icon set. Run from the repo root:
//   node scripts/android-icon-check.mjs
//
// Exit codes:
//   0 = every icon resource is present, at its density, and wired up
//   1 = at least one icon resource is missing or malformed
//
// This exists because the store guide named a 512px icon path that did not
// exist, and a launcher icon set can go stale without any resource compile
// failing. Both cases are silent, so they get a gate.

import { readFileSync, existsSync, statSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const RES = 'android/app/src/main/res';
const STORE_ICON = 'android/app/src/main/ic_launcher/play-store-icon-512.png';

// Legacy launcher bitmaps: density -> the pixel size Android expects.
const MIPMAPS = {
  mdpi: 48,
  hdpi: 72,
  xhdpi: 96,
  xxhdpi: 144,
  xxxhdpi: 192,
};

// Adaptive foreground: 108dp canvas at xxxhdpi (scale 4).
const FOREGROUND_PX = 108 * 4;

const failures = [];

function fail(subject, message) {
  failures.push(`${subject}: ${message}`);
}

// PNG IHDR: width and height are big-endian u32 at byte offsets 16 and 20.
function pngSize(path) {
  const head = readFileSync(path).subarray(0, 24);
  if (head.toString('latin1', 1, 4) !== 'PNG') return null;
  return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
}

function checkPng(path, expected) {
  if (!existsSync(path)) {
    fail(path, 'missing');
    return;
  }
  const size = pngSize(path);
  if (!size) {
    fail(path, 'not a PNG');
    return;
  }
  if (size.width !== expected || size.height !== expected) {
    fail(path, `is ${size.width}x${size.height}, expected ${expected}x${expected}`);
  }
  // A launcher bitmap is artwork, not a placeholder; a near-empty file is a
  // sign it was overwritten by a stub rather than regenerated.
  // Only above 96px is a sub-kilobyte file proof of a stub; at 48px a real
  // icon can compress small.
  if (expected > 96 && statSync(path).size < 512) {
    fail(path, 'is suspiciously small - likely a placeholder, not artwork');
  }
}

// A 1x1 opaque PNG, written into a temp fixture so the rules suite can prove
// "an icon set at the right sizes passes" without shipping 13 fixtures.
export function tinyPng(size = 1) {
  const crcTable = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c >>> 0;
    }
    return table;
  })();
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor
  // Deterministic noise, so a fixture bitmap is the size of artwork rather than of a
  // flat fill and reaches the checks past the placeholder guard.
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x++) {
    const v = (x * 37 + size * 11) & 0xff;
    row[1 + x * 3] = v;
    row[2 + x * 3] = v;
    row[3 + x * 3] = v;
  }
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function check(root = '.') {
  failures.length = 0;
  const res = join(root, RES);

  for (const [density, px] of Object.entries(MIPMAPS)) {
    for (const name of ['ic_launcher.png', 'ic_launcher_round.png']) {
      checkPng(join(res, `mipmap-${density}`, name), px);
    }
  }

  checkPng(join(res, 'drawable', 'ic_launcher_logo.png'), FOREGROUND_PX);
  checkPng(join(root, STORE_ICON), 512);

  // The adaptive icon XML must point at resources that exist.
  const ADAPTIVE = ['mipmap-anydpi-v26/ic_launcher.xml', 'mipmap-anydpi-v26/ic_launcher_round.xml'];
  const DRAWABLE_REF = /android:drawable="@(?:drawable|mipmap|color)\/([A-Za-z0-9_]+)"/g;

  for (const rel of ADAPTIVE) {
    const path = join(res, rel);
    if (!existsSync(path)) {
      fail(path, 'missing');
      continue;
    }
    const body = readFileSync(path, 'utf8');
    const refs = [...body.matchAll(DRAWABLE_REF)];
    if (refs.length === 0) fail(path, 'declares no drawable');
    for (const [, name] of refs) {
      const candidates = [
        join(res, 'drawable', `${name}.xml`),
        join(res, 'drawable', `${name}.png`),
        join(res, 'values', 'colors.xml'),
      ];
      const found = candidates.some((c) => existsSync(c) && (c.endsWith('colors.xml')
        ? new RegExp(`name="${name}"`).test(readFileSync(c, 'utf8'))
        : true));
      if (!found) fail(path, `points at @drawable/${name}, which does not exist`);
    }
  }

  // The background must be the parchment the artwork sits on, not an old brand
  // color left behind when the icon changed.
  const background = join(res, 'drawable', 'ic_launcher_background.xml');
  if (!existsSync(background)) {
    fail(background, 'missing');
  } else {
    const color = /android:color="#([0-9A-Fa-f]{6})"/.exec(readFileSync(background, 'utf8'));
    if (!color) {
      fail(background, 'defines no solid color');
    } else {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(color[1].slice(i, i + 2), 16));
      // Parchment is warm and light: red > green > blue, all channels bright.
      if (!(r > 200 && g > 180 && b > 140 && r >= g && g >= b)) {
        fail(background, `#${color[1].toUpperCase()} is not the parchment background`);
      }
    }
  }

  return failures.slice();
}

// Resolved paths, because a junction or a short name makes the raw strings differ.
const isMain = process.argv[1] && realpathSync(process.argv[1]).replace(/\\/g, '/') === fileURLToPath(import.meta.url).replace(/\\/g, '/');

if (isMain) {
  const found = check();
  if (found.length > 0) {
    for (const line of found) console.error(`FAIL ${line}`);
    console.error(`\n${found.length} icon resource problem(s).`);
    process.exit(1);
  }
  console.log('PASS 13 icon resources present and sized; adaptive XML and background wired.');
}
