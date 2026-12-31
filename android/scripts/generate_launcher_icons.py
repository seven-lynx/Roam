"""Generate the Android launcher icon set from the master compass artwork.

Usage:
    python android/scripts/generate_launcher_icons.py --source <512px png>

The master is the vintage compass rose on parchment (512x512). The square art
is scaled with its aspect ratio preserved and never stretched:

- legacy mipmap ic_launcher / ic_launcher_round: straight resize per density
- adaptive foreground: 108dp canvas, art inside the 66dp safe zone (72/108)
- adaptive background: flat parchment sampled from the artwork's border
- Play Store high-res icon: 512x512, uncropped

Requires Pillow. This is a build-time authoring tool, not a runtime dependency.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from PIL import Image

DENSITIES = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}

ADAPTIVE_CANVAS_DP = 108
SAFE_ZONE_DP = 66
XXXHDPI_SCALE = 4
PLAY_ICON_PX = 512


def sample_parchment(img: Image.Image) -> tuple[int, int, int]:
    """Median of the outer border, the paper behind the compass."""
    w, h = img.size
    pixels = [img.getpixel((x, 2)) for x in range(0, w, 8)]
    pixels += [img.getpixel((2, y)) for y in range(0, h, 8)]
    pixels.sort(key=sum)
    return pixels[len(pixels) // 2][:3]


def resize_square(img: Image.Image, size: int) -> Image.Image:
    if img.width == img.height:
        return img.resize((size, size), Image.LANCZOS)
    raise ValueError("artwork is not square; refusing to stretch it")


def adaptive_foreground(img: Image.Image) -> Image.Image:
    canvas = ADAPTIVE_CANVAS_DP * XXXHDPI_SCALE
    art = canvas * SAFE_ZONE_DP // ADAPTIVE_CANVAS_DP
    fg = Image.new("RGBA", (canvas, canvas), (0, 0, 0, 0))
    art_img = resize_square(img.convert("RGBA"), art)
    offset = (canvas - art) // 2
    fg.paste(art_img, (offset, offset), art_img)
    return fg


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()

    res = args.root / "app" / "src" / "main" / "res"
    if not res.is_dir():
        print(f"missing resource dir: {res}", file=sys.stderr)
        return 1

    source = Image.open(args.source).convert("RGB")
    if source.width != source.height:
        print("source artwork is not square", file=sys.stderr)
        return 1

    for density, px in DENSITIES.items():
        icon = resize_square(source, px)
        target = res / f"mipmap-{density}"
        target.mkdir(parents=True, exist_ok=True)
        icon.save(target / "ic_launcher.png", optimize=True)
        icon.save(target / "ic_launcher_round.png", optimize=True)
        print(f"mipmap-{density}: {px}x{px}")

    drawable = res / "drawable"
    drawable.mkdir(parents=True, exist_ok=True)
    adaptive_foreground(source).save(drawable / "ic_launcher_logo.png", optimize=True)
    print("drawable/ic_launcher_logo.png: "
          f"{ADAPTIVE_CANVAS_DP * XXXHDPI_SCALE}x{ADAPTIVE_CANVAS_DP * XXXHDPI_SCALE}")

    parchment = sample_parchment(source)
    color = "#{:02X}{:02X}{:02X}".format(*parchment)
    (drawable / "ic_launcher_background.xml").write_text(
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<shape xmlns:android="http://schemas.android.com/apk/res/android">\n'
        f'    <solid android:color="{color}" />\n'
        "</shape>",
        encoding="utf-8",
        newline="\n",
    )
    print(f"drawable/ic_launcher_background.xml: {color}")

    store = args.root / "app" / "src" / "main" / "ic_launcher" / "play-store-icon-512.png"
    store.parent.mkdir(parents=True, exist_ok=True)
    resize_square(source, PLAY_ICON_PX).save(store, optimize=True)
    print(f"app/src/main/ic_launcher/play-store-icon-512.png: {PLAY_ICON_PX}x{PLAY_ICON_PX}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
