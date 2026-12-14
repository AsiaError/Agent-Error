#!/usr/bin/env python3
"""One image in, every launcher icon out.

    python3 tooling/set-logo.py ~/Downloads/logo.png
    python3 tooling/set-logo.py logo.png --dry-run

Writes the master (app/assets/brand/logo.png, 1024 px) and the Android launcher
set for every density: the square and round icons, the adaptive-icon foreground
(the art inset so the launcher's mask never clips it), and the frost / ink /
night variants the in-app icon picker offers.

Needs Pillow (`pip install Pillow`). The image should be square and at least
432 px; anything else is centred on a transparent 1024 canvas without stretching.
"""

import argparse
import pathlib
import sys

try:
    from PIL import Image, ImageDraw
except ImportError:  # pragma: no cover - the message is the point
    sys.exit('set-logo: Pillow is missing (pip install Pillow)')

ROOT = pathlib.Path(__file__).resolve().parent.parent
MASTER = ROOT / 'app' / 'assets' / 'brand' / 'logo.png'
RES = ROOT / 'app' / 'android' / 'app' / 'src' / 'main' / 'res'

MASTER_SIDE = 1024

# Launcher icon side per density (48 dp at mdpi) and the adaptive foreground,
# which is 108 dp with the art inside the middle 72 dp.
ICON = {'mdpi': 48, 'hdpi': 72, 'xhdpi': 96, 'xxhdpi': 144, 'xxxhdpi': 192}
FOREGROUND = {d: round(s * 108 / 48) for d, s in ICON.items()}

# The names the icon picker switches between; all of them take the new art.
SQUARE = ('ic_launcher', 'ic_launcher_frost', 'ic_launcher_ink', 'ic_launcher_night')
ROUND = tuple(f'{name}_round' for name in SQUARE)
FOREGROUNDS = tuple(f'{name}_foreground' for name in SQUARE)


def load(source: pathlib.Path) -> Image.Image:
    image = Image.open(source)
    image = image.convert('RGBA')
    side = min(image.size)
    if image.width != image.height:
        left = (image.width - side) // 2
        top = (image.height - side) // 2
        image = image.crop((left, top, left + side, top + side))
    if side < 432:
        print(f'set-logo: {source.name} is {side} px; 432 px or more keeps it crisp', file=sys.stderr)
    return image.resize((MASTER_SIDE, MASTER_SIDE), Image.LANCZOS)


def square(master: Image.Image, side: int) -> Image.Image:
    return master.resize((side, side), Image.LANCZOS)


def round_icon(master: Image.Image, side: int) -> Image.Image:
    art = square(master, side)
    mask = Image.new('L', (side * 4, side * 4), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, side * 4 - 1, side * 4 - 1), fill=255)
    art.putalpha(Image.composite(art.getchannel('A'), Image.new('L', art.size, 0), mask.resize(art.size, Image.LANCZOS)))
    return art


def foreground(master: Image.Image, side: int) -> Image.Image:
    """The adaptive foreground: the art inside the safe 72/108 square."""
    art = square(master, round(side * 72 / 108))
    canvas = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    offset = (side - art.width) // 2
    canvas.paste(art, (offset, offset), art)
    return canvas


def main() -> int:
    parser = argparse.ArgumentParser(description='Install an image as the app logo everywhere.')
    parser.add_argument('image', type=pathlib.Path)
    parser.add_argument('--dry-run', action='store_true', help='print the files, write nothing')
    args = parser.parse_args()

    if not args.image.is_file():
        sys.exit(f'set-logo: no such image: {args.image}')
    master = load(args.image)

    writes: list[tuple[pathlib.Path, Image.Image]] = [(MASTER, master)]
    for density, side in ICON.items():
        folder = RES / f'mipmap-{density}'
        for name in SQUARE:
            writes.append((folder / f'{name}.png', square(master, side)))
        for name in ROUND:
            writes.append((folder / f'{name}.png', round_icon(master, side)))
        for name in FOREGROUNDS:
            writes.append((folder / f'{name}.png', foreground(master, FOREGROUND[density])))

    for path, _ in writes:
        print(path.relative_to(ROOT))
    if args.dry_run:
        return 0

    for path, image in writes:
        path.parent.mkdir(parents=True, exist_ok=True)
        image.save(path, 'PNG', optimize=True)
    print(f'set-logo: {len(writes)} files written. Rebuild the app to see the new icon.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
