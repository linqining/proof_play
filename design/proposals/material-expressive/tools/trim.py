#!/usr/bin/env python3
"""Trim bottom whitespace from full-page screenshots (PIL, exact-color match)."""
import sys
from PIL import Image, ImageChops

def trim(path, out=None, bg=(255, 255, 255), pad_bottom=0):
    img = Image.open(path).convert('RGB')
    diff = ImageChops.difference(img, Image.new('RGB', img.size, bg))
    bbox = diff.getbbox()
    if bbox is None:
        print(f'{path}: blank image')
        return
    bottom = min(bbox[3] + pad_bottom, img.height)
    cropped = img.crop((0, 0, img.width, bottom))
    out = out or path
    cropped.save(out, 'PNG')
    print(f'{out}: {img.width}x{img.height} -> {cropped.width}x{cropped.height}')

if __name__ == '__main__':
    path = sys.argv[1]
    out = sys.argv[2] if len(sys.argv) > 2 else None
    bg = tuple(int(x) for x in sys.argv[3].split(',')) if len(sys.argv) > 3 else (255, 255, 255)
    trim(path, out, bg)
