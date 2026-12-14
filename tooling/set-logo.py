#!/usr/bin/env python3
"""One image in, the app's logo everywhere.

    python3 tooling/set-logo.py ~/Downloads/logo.jpg
    python3 tooling/set-logo.py logo.png --dry-run
    python3 tooling/set-logo.py logo.png --keep-background

Writes:
  app/assets/brand/logo.png      the glyph alone, transparent, square (in-app mark)
  app/assets/brand/tile.png      the glyph on the cream launcher tile (splash, about)
  app/android/app/src/main/res/mipmap-*/ic_launcher*.png
                                 square, round, adaptive foreground and the
                                 frost / ink / night variants

A photo or render with a flat light background is cut out: near-white becomes
transparent and the ink keeps one flat colour, so the mark stays crisp at 48 px
and reads on both light and dark pages. `--keep-background` copies the image as
it is instead.

Needs Pillow and numpy (`pip install Pillow numpy`).
"""

import argparse
import pathlib
import sys

try:
    import numpy as np
    from PIL import Image, ImageDraw
except ImportError:  # pragma: no cover - the message is the point
    sys.exit('set-logo: needs Pillow and numpy (pip install Pillow numpy)')

ROOT = pathlib.Path(__file__).resolve().parent.parent
BRAND = ROOT / 'app' / 'assets' / 'brand'
RES = ROOT / 'app' / 'android' / 'app' / 'src' / 'main' / 'res'

MASTER = 1024
# Glyph height as a fraction of the canvas. The launcher's 108 dp grid keeps
# 18 dp of bleed, so 0.62 of the side survives every mask shape.
GLYPH_IN_TILE = 0.62
TILE_COLOUR = (244, 243, 239, 255)  # the cream of the artwork's paper

ICON = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
FOREGROUND = {d: round(s * 108 / 48) for d, s in ICON.items()}
SQUARE = ('ic_launcher', 'ic_launcher_frost', 'ic_launcher_ink', 'ic_launcher_night')
ROUND = tuple(f'{name}_round' for name in SQUARE)
FOREGROUNDS = tuple(f'{name}_foreground' for name in SQUARE)


def cut_out(image: Image.Image) -> Image.Image:
    """Flat light background to transparent, ink to one colour."""
    rgb = np.asarray(image.convert('RGB')).astype(np.float32)
    luminance = rgb @ np.array([0.299, 0.587, 0.114], dtype=np.float32)
    paper, ink = np.percentile(luminance, 95), np.percentile(luminance, 1)
    if paper - ink < 60:
        sys.exit('set-logo: the image has no light background to cut out; pass --keep-background')
    alpha = np.clip((paper - 12 - luminance) / (paper - 12 - (ink + 60)), 0, 1)
    darkest = rgb.reshape(-1, 3)[np.argsort(luminance.reshape(-1))[:2000]].mean(axis=0)
    rgba = np.zeros((*luminance.shape, 4), dtype=np.uint8)
    rgba[..., :3] = darkest.astype(np.uint8)
    rgba[..., 3] = (alpha * 255).astype(np.uint8)
    return Image.fromarray(rgba, 'RGBA')


def trim(image: Image.Image) -> Image.Image:
    box = image.getchannel('A').point(lambda a: 255 if a > 24 else 0).getbbox()
    if box is None:
        sys.exit('set-logo: the image is empty once the background is cut out')
    return image.crop(box)


def centred(glyph: Image.Image, side: int, height: float) -> Image.Image:
    """The glyph, scaled to `height` of the square and centred on a transparent one."""
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    target = round(side * height)
    scale = target / glyph.height
    art = glyph.resize((max(1, round(glyph.width * scale)), target), Image.LANCZOS)
    canvas.paste(art, ((side - art.width) // 2, (side - art.height) // 2), art)
    return canvas


def tile(glyph: Image.Image, side: int, radius: float) -> Image.Image:
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    ImageDraw.Draw(canvas).rounded_rectangle(
        (0, 0, side - 1, side - 1), radius=round(side * radius), fill=TILE_COLOUR
    )
    canvas.alpha_composite(centred(glyph, side, GLYPH_IN_TILE))
    return canvas


def circle(glyph: Image.Image, side: int) -> Image.Image:
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    ImageDraw.Draw(canvas).ellipse((0, 0, side - 1, side - 1), fill=TILE_COLOUR)
    canvas.alpha_composite(centred(glyph, side, GLYPH_IN_TILE))
    return canvas


def main() -> int:
    parser = argparse.ArgumentParser(description='Install an image as the app logo everywhere.')
    parser.add_argument('image', type=pathlib.Path)
    parser.add_argument('--dry-run', action='store_true', help='print the files, write nothing')
    parser.add_argument('--keep-background', action='store_true', help='do not cut the background out')
    args = parser.parse_args()

    if not args.image.is_file():
        sys.exit(f'set-logo: no such image: {args.image}')
    source = Image.open(args.image).convert('RGBA')
    glyph = source if args.keep_background else trim(cut_out(source))

    writes: list[tuple[pathlib.Path, Image.Image]] = [
        (BRAND / 'logo.png', glyph),
        (BRAND / 'tile.png', tile(glyph, MASTER, 0.22)),
    ]
    for density, side in ICON.items():
        folder = RES / f'mipmap-{density}'
        for name in SQUARE:
            writes.append((folder / f'{name}.png', tile(glyph, side, 0.22)))
        for name in ROUND:
            writes.append((folder / f'{name}.png', circle(glyph, side)))
        for name in FOREGROUNDS:
            writes.append((folder / f'{name}.png', centred(glyph, FOREGROUND[density], 0.72)))

    for path, _ in writes:
        print(path.relative_to(ROOT))
    print(f'\nglyph {glyph.width}x{glyph.height}, aspect {glyph.width / glyph.height:.3f}')
    if args.dry_run:
        return 0

    for path, image in writes:
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path, 'PNG', optimize=True)
    print(f'set-logo: {len(writes)} files written. Rebuild the app to see the new icon.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
