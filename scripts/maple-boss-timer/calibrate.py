import base64
import json
from pathlib import Path
import sys

from PIL import Image


def image_at(directory, name):
    with Image.open(directory / name) as image:
        if image.size != (2560, 1440):
            raise ValueError(f"Calibration image must be 2560 x 1440: {name}")
        return image.convert("RGB")


def shape(image, x0, y0, x1, y1):
    lit = []
    dark = []
    for y in range(y0, y1, 2):
        for x in range(x0, x1, 2):
            pixel = image.getpixel((x, y))
            if min(pixel) >= 165:
                lit.append((x, y))
            elif max(pixel) <= 94:
                dark.append((x, y))
    return {"lit": lit, "dark": dark}


def crop_bytes(image, x, y, width, height):
    cropped = image.crop((x, y, x + width, y + height)).convert("RGBA")
    return base64.b64encode(cropped.tobytes()).decode("ascii")


directory = Path(sys.argv[1])
if len(sys.argv) > 2 and sys.argv[2] == "--fixtures":
    samples = []
    for path in sorted(directory.glob("*.jpg")):
        image = image_at(directory, path.name)
        samples.append({
            "name": path.name,
            "map": crop_bytes(image, 80, 10, 420, 44),
            "timer": crop_bytes(image, 1080, 120, 390, 130),
        })
    print(json.dumps(samples))
else:
    limbo = image_at(directory, "\ub9bc\ubcf4_\ubcf4\uc0c1\ubc29.jpg")
    karing = image_at(directory, "\uce74\ub9c1_\ubcf4\uc0c1\ubc29.jpg")
    hyungseong = image_at(directory, "\ud749\uc131_\ubcf4\uc0c1\ubc29.jpg")
    print(json.dumps({
        "timerLabel": shape(limbo, 1115, 128, 1212, 154),
        "rewardNames": {
            "limbo": shape(limbo, 196, 15, 350, 38),
            "karing": shape(karing, 171, 15, 350, 38),
            "hyungseong": shape(hyungseong, 173, 15, 327, 38),
        },
    }))
