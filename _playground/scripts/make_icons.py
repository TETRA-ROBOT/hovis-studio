"""Draws Bori (the mascot) as build/icon.png (512x512). electron-builder derives the
Linux icon set and the Windows .ico from this one PNG.  Run: npm run icons"""
from pathlib import Path

from PIL import Image, ImageDraw

S = 4  # draw at 4x and downscale for smooth edges
SIZE = 512 * S
INK, PURPLE, CYAN, BG = (43, 45, 66), (124, 108, 242), (56, 208, 240), (234, 246, 255)


def box(x0, y0, x1, y1):
    return [x0 * S, y0 * S, x1 * S, y1 * S]


img = Image.new('RGBA', (SIZE, SIZE), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle(box(16, 16, 496, 496), radius=110 * S, fill=BG)
d.rounded_rectangle(box(248, 70, 264, 175), radius=8 * S, fill=INK)            # antenna
d.ellipse(box(228, 40, 284, 96), fill=CYAN, outline=INK, width=10 * S)               # bulb
for x in (62, 418):                                                                  # ears
    d.rounded_rectangle(box(x, 230, x + 34, 340), radius=14 * S, fill=PURPLE, outline=INK, width=9 * S)
d.rounded_rectangle(box(88, 150, 424, 440), radius=90 * S, fill=(255, 255, 255), outline=INK, width=14 * S)
for x in (180, 290):                                                                 # eyes
    d.ellipse(box(x, 230, x + 44, 292), fill=INK)
    d.ellipse(box(x + 10, 240, x + 24, 256), fill=(255, 255, 255))
d.arc(box(196, 290, 316, 380), start=20, end=160, fill=INK, width=14 * S)          # smile
for x in (130, 350):                                                                 # cheeks
    d.ellipse(box(x, 312, x + 40, 340), fill=(255, 182, 193))

out = Path(__file__).resolve().parent.parent / 'build' / 'icon.png'
img.resize((512, 512), Image.LANCZOS).save(out)
print(f'wrote {out}')
