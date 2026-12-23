# Roam Brand Guidelines

**Concept**: A symmetrical front-facing armored mechanical cyborg lynx head crafted from chamfered Dark Oxide-Titanium plates (`#243842`, `#36505E`, `#4D6B7A`) on Deep Abyssal Workstation Black (`#07100F`), defined by tall pointed ears crowned with CRT Phosphor-edged (`#59B3AE`) dark carbon bristle tufts, wide flared diamond cheek-ruff armor edged in Wanderer Bone-Parchment (`#E6DCC3`), six machined Brass-Gold (`#C9A24B` / `#E0B45F`) hinge rivets, and glowing CRT Phosphor Verdigris (`#59B3AE` / `#7FD0CB`) optical brow guards framing warm Brass-Gold (`#E0B45F`) feline vertical-slit eyes above a Burnished Ember (`#C97B3A`) nose shield.

## What Changed From Legacy Art (Identity Reconciliation & Canonical Creation)

1. **Created Canonical `docs/branding/` Core Set & Retired the Split Legacy Icons**: Previously, `Roam` had no `docs/branding/` directory (`7 missing` in `art-baseline-check.mjs`), while `web/public/` carried two unrelated assets: a painterly raster parchment-and-ocean compass with tiny serif `N/E/S/W` letters (`icon-16/32/512/1024.png`, `apple-touch-icon.png`, `favicon.ico`) and an auto-traced `1254x1254` VTracer studio silhouette (`7lynx-logo.svg` / `7lynx-logo.png`).
2. **Promoted the Owner-Selected Darker Mechanical Lynx (`roam-icon-round3.md`, `Roam OS`)**: Following the owner's Round 2/3 direction (*"The curious fox should be a curious mechanical lynx. The cyborg lynx is sort of my theme... I like the darker one"*), the canonical mark promotes the stealth dark-titanium cyborg lynx into clean flat-geometric vector SVG paths that scale from `16px` (`favicon.svg`) to `512px` (`mark.svg`, `icon-512.png`).
3. **Grounded Palette in `ROAM-OS` Wanderer Workstation Tokens (`web/src/app/globals.css`) & Separated From Fleet Peers**: Uses `ROAM-OS`'s exact CSS tokens (`--bg: #07100F`, `--color-oxide-2/3: #192C34` / `#223741`, `--phosphor: #59B3AE` / `#7FD0CB`, `--accent-strong: #E0B45F`, `--color-bone: #E6DCC3`, `--color-ember: #C97B3A`). Its dark gunmetal-oxide feline chassis, tall tufted ears, wide diamond cheek ruffs, and vertical slit pupils keep it unmistakably distinct from `HoundMind`'s bright `#F0A53A` amber canine hound, `Skipparr`'s navy/gold captain parrot, and `Calotype`'s copper darkroom contact sheet.

## Palette

Anchored directly in `web/src/app/globals.css` (`ROAM-OS · WANDERER WORKSTATION` and `Roam Classic`):

| Token | Hex | Role | Contrast / Notes |
| --- | --- | --- | --- |
| `--bg` | `#07100F` | Deep Abyssal Screen Black — icon tile ground, feline vertical slit pupils, wordmark on light Classic surfaces | 14.3:1 against `#E6DCC3` (WCAG AAA); 18.8:1 against `#FFFFFF` (WCAG AAA) |
| `--panel` | `#0F1F24` | Wanderer Instrument Panel — `social-card.png` inner panel (`--color-oxide`: `#12222A`; `--line`: `#28444A`) | 12.6:1 against `#E6DCC3` (WCAG AAA) |
| `--oxide-armor` | `#243842` | Dark Oxide-Titanium — main lynx cranial and cheek-ruff armor shell (`#36505E` brow/cheek plates; `#4D6B7A` nasal bridge, 3.8:1 on `#07100F`) | Framed by `#E6DCC3` (14.3:1) outer trim so silhouette contrast exceeds WCAG AAA |
| `--color-bone` | `#E6DCC3` | Wanderer Bone-Parchment — articulated ear rim, diamond cheek-ruff tips, split muzzle plates, primary dark-surface wordmark (`--color-parchment`: `#ECE3CF`) | 14.3:1 against `#07100F` (WCAG AAA) |
| `--phosphor` | `#59B3AE` | CRT Phosphor Verdigris — ear-tuft rim filaments, forehead telemetry slit, lower orbital cradles, dark-mode wordmark accent | 8.0:1 against `#07100F` (WCAG AAA) |
| `--phosphor-bright` | `#7FD0CB` | Bright Phosphor — upper feline optical brow guards and dark-surface monospace telemetry | 11.4:1 against `#07100F` (WCAG AAA) |
| `--verdigris-deep` | `#1F6865` | Accessible Deep Verdigris — `am` wordmark accent on light `#FFFFFF` (`Roam Classic`) surfaces (`--color-verdigris` subtitle `#2E4A4D` is 9.4:1 on `#FFFFFF`) | 6.5:1 against `#FFFFFF` (WCAG AA) |
| `--accent-strong` | `#E0B45F` | Wanderer Brass-Gold — upturned feline irises and ear-hinge rivets (`--accent`: `#C9A24B` brow/cheek rivets, 8.2:1 on `#07100F`) | 10.4:1 against `#07100F` (WCAG AAA) |
| `--color-ember` | `#C97B3A` | Burnished Copper-Ember — chamfered triangular feline nose shield (`--warn`: `#E08A4A`, 6.8:1 on `#07100F`) | 5.5:1 against `#07100F` (WCAG AA) |

## Typography

- **Wordmark**: `Space Grotesk Bold` / `Space Grotesk ExtraBold` (matching `--font-sans: var(--font-space-grotesk)` in `ROAM-OS`, with `Geist` / `Segoe UI` / `Inter` system fallback), set in Title Case (`Roam`, `-0.025em` tracking) with `Ro` in `#07100F` (`#E6DCC3` on dark surfaces) and `am` accented in `#1F6865` on light surfaces or `#59B3AE` on dark surfaces.
- **Telemetry & UI Kickers**: `IBM Plex Mono SemiBold` (`--font-mono`, fallback `Cascadia Mono` / `Consolas`) for `REDISCOVER THE WEB · ONE BUTTON · CURATED BY HUMANS`, Wilson-score telemetry, and deck coordinates; `Silkscreen` (`--font-pixel`) reserved strictly for in-app `ROAM-OS` hardware keycaps and window bars above `10px`.

## Clear Space & Sizing

- Maintain clear space around the rounded tile of at least `1/8` of the mark's width (`64px` on the `512px` canvas).
- Keep the full tufted-ear-to-chin lynx silhouette centered inside the inner `60%–76%` safe zone when adapting to Android `108dp` (`66dp` safe circle) adaptive launcher icons.
- Use `favicon.svg` at `16px–24px` (where micro-rivets and fine panel seams simplify to bold tufted ears, wide bone-rimmed diamond cheek ruffs, phosphor brows, and gold eyes).
- Use `mark.svg` from `24px` to `512px`.

## Do / Don't

- **Do** preserve all three anatomical + mechanical lynx anchors: **tall pointed ears with vertical bristle tufts**, **wide diamond cheek-ruff armor plates**, and **phosphor-framed gold feline eyes**.
- **Do** keep the chassis in dark Oxide-Titanium (`#243842` / `#36505E`) edged with Bone-Parchment (`#E6DCC3`) so the silhouette remains high-contrast on `#07100F` without turning bright orange/amber.
- **Do** use `mark-mono.svg` (`currentColor`, `fill-rule="evenodd"`) for single-ink stamps, monochrome CRT masks, and laser-etched deck plates.
- **Don't** revert to the retired raster nautical compass with tiny `N/E/S/W` serif text or uncleaned 1254px auto-traced VTracer paths.
- **Don't** recolor the lynx head to bright amber/orange (`HoundMind` owns the `#F0A53A` amber canine silhouette).

## Canonical Assets

- [`mark.svg`](mark.svg) — Primary vector mark (`512x512` viewBox, transparent outside tile)
- [`mark-mono.svg`](mark-mono.svg) — Single-ink (`currentColor`, `fill-rule="evenodd"`) vector mark
- [`logo.svg`](logo.svg) — Horizontal mark + `Roam` wordmark lockup (`680x160` viewBox)
- [`favicon.svg`](favicon.svg) — Small-size `32x32` icon simplified for `16px` browser tab legibility
- [`icon-512.png`](icon-512.png) — `512x512` PNG product icon
- [`social-card.png`](social-card.png) — `1200x630` PNG link preview card (`social-card.svg` source)
