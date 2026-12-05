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


# Bounds cover each map name without its difficulty suffix, including the
# second name row in the expanded minimap. All coordinates are in QHD pixels.
COMBAT_MAPS = {
    "limbo": [
        ("\ub9bc\ubcf4_1\ud398.jpg", (195, 14, 368, 39)),
        ("\ub9bc\ubcf4_2\ud398_\ub05d.jpg", (195, 14, 368, 39)),
        ("\ub9bc\ubcf4_3\ud398_\ud074\ub9ac\uc5b4\uc9c1\uc804.jpg", (195, 14, 321, 39)),
    ],
    "karing": [
        ("\uce74\ub9c1_!\ud398_\ud63c\ub3c8\ub05d.jpg", (92, 89, 229, 114)),
        ("\uce74\ub9c1_1\ud398_\uad81\uae30\ub05d.jpg", (92, 89, 224, 114)),
        ("\uce74\ub9c1_1\ud398_\ub3c4\uc62c.jpg", (92, 89, 225, 114)),
        ("\uce74\ub9c1_2\ud398_\ub05d.jpg", (92, 89, 197, 114)),
        ("\uce74\ub9c1_2\ud398_\ub05d\uc9c1\uc804.jpg", (92, 89, 247, 114)),
    ],
    "hyungseong": [
        ("\ud749\uc131_\uc2dc\uc791.jpg", (92, 89, 220, 114)),
        ("\ud749\uc131_\ub05d\uc9c1\uc804.jpg", (92, 89, 261, 114)),
    ],
}


directory = Path(sys.argv[1])
if len(sys.argv) > 2 and sys.argv[2] == "--fixtures":
    samples = []
    for path in sorted(directory.glob("*.jpg")):
        image = image_at(directory, path.name)
        samples.append({
            "name": path.name,
            "map": crop_bytes(image, 80, 10, 420, 110),
            "timer": crop_bytes(image, 1080, 120, 390, 130),
            "practice": crop_bytes(image, 1180, 215, 245, 90),
        })
    print(json.dumps(samples))
else:
    limbo = image_at(directory, "\ub9bc\ubcf4_\ubcf4\uc0c1\ubc29.jpg")
    karing = image_at(directory, "\uce74\ub9c1_\ubcf4\uc0c1\ubc29.jpg")
    hyungseong = image_at(directory, "\ud749\uc131_\ubcf4\uc0c1\ubc29.jpg")
    calibration = {
        "timerLabel": shape(limbo, 1115, 128, 1212, 154),
        "combatNames": {
            boss: [shape(image_at(directory, name), *bounds) for name, bounds in images]
            for boss, images in COMBAT_MAPS.items()
        },
        "rewardNames": {
            "limbo": shape(limbo, 196, 15, 350, 38),
            "karing": shape(karing, 171, 15, 350, 38),
            "hyungseong": shape(hyungseong, 173, 15, 327, 38),
        },
    }
    if len(sys.argv) == 4 and sys.argv[2] == "--diary":
        practice_path = Path(sys.argv[3])
        practice = image_at(practice_path.parent, practice_path.name)
        # Only coordinate masks of UI text are included in the client bundle.
        calibration["normalRewards"] = {
            "limbo": shape(limbo, 366, 15, 405, 42),
            "karing": shape(karing, 344, 15, 383, 42),
            "hyungseong": shape(hyungseong, 310, 15, 349, 42),
        }
        calibration["practice"] = shape(practice, 1190, 220, 1385, 242)
    print(json.dumps(calibration, separators=(",", ":")))
