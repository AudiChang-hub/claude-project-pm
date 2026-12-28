"""Finishes capture.ps1's shots in place: crops each to its content, scales it to its width in the README, and reduces it
to 256 colors with its transparency. Needs Pillow. Usage: python -X utf8 docs/demo/finish.py <image>…"""
import sys
from pathlib import Path

from PIL import Image

WIDTHS = {"overview": 2400, "hero": 1600, "board": 1600, "how-states": 1000}

for file in map(Path, sys.argv[1:]):
    width = next(w for name, w in WIDTHS.items() if file.name.startswith(name))
    image = Image.open(file).convert("RGBA")
    box = image.getchannel("A").getbbox()
    if box[3] == image.height:
        sys.exit(f"{file.name}: the page is taller than its window; make its Size in capture.ps1 larger")
    image = image.crop(box)
    if image.width != width:
        image = image.resize((width, round(image.height * width / image.width)), Image.Resampling.LANCZOS)
    image.quantize(256, method=Image.Quantize.FASTOCTREE, dither=Image.Dither.FLOYDSTEINBERG).save(file, optimize=True)
    print(f"{file.name} {image.width}x{image.height} {file.stat().st_size // 1024} KB")
