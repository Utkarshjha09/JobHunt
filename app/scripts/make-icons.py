"""Generate launcher, splash, notification, and web icons with Pillow."""

import json
from pathlib import Path

from PIL import Image, ImageDraw

APP = Path(__file__).resolve().parents[1]
BRAND = json.loads((APP / "src/components/brand.json").read_text(encoding="utf-8"))
SUPERSAMPLE = 4


def mark(size, width, monochrome=False):
    canvas = size * SUPERSAMPLE
    image = Image.new("RGBA", (canvas, canvas))
    draw = ImageDraw.Draw(image)
    scale = canvas * width / 66
    colors = ("white", "white") if monochrome else (BRAND["paper"], BRAND["shadow"])
    for polygon, color in zip(BRAND["polygons"], colors):
        draw.polygon(
            [(canvas / 2 + (x - 50) * scale, canvas / 2 + (y - 50) * scale) for x, y in polygon],
            fill=color,
        )
    return image.resize((size, size), Image.Resampling.LANCZOS)


def background(size):
    return Image.new("RGB", (size, size), BRAND["background"])


def icon(size):
    image = background(size)
    symbol = mark(size, 0.60)
    image.paste(symbol, mask=symbol.getchannel("A"))
    return image


if __name__ == "__main__":
    assets = {
        "brand-mark.png": mark(256, 0.66),
        "icon.png": icon(1024),
        "android-icon-background.png": background(1024),
        "android-icon-foreground.png": mark(1024, 0.42),
        "android-icon-monochrome.png": mark(1024, 0.42, monochrome=True),
        "splash-icon.png": mark(1024, 0.70),
        "notification-icon.png": mark(96, 0.82, monochrome=True),
        "favicon.png": icon(48),
    }
    for name, image in assets.items():
        image.save(APP / "assets" / name, optimize=True)

    preview = Image.new("RGB", (640, 300), BRAND["paper"])
    preview.paste(icon(240), (30, 30))
    for size, x in [(112, 310), (56, 451), (32, 535)]:
        image = icon(size)
        mask = Image.new("L", image.size)
        ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
        preview.paste(image, (x, 85 - size // 2 + 32), mask)
    preview.save(APP / "scripts/icon-preview.png", optimize=True)
