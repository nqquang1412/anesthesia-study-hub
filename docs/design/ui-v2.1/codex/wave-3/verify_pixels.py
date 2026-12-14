"""Kiểm tra từng pixel của bốn mặt hỏi trên mỗi nền tảng. Cần Pillow."""
import hashlib
import json
import math
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent
CORNERS = [(0, 0), (0.875, 0), (0, 0.875), (0.875, 0.875)]
TARGET = bytes((195, 80, 57, 255))
OTHER = bytes((40, 57, 67, 255))


def verify(platform):
    record = json.loads((ROOT / f"{platform}-pixels.json").read_text(encoding="utf8"))

    def pixels(label, digest):
        path = ROOT / f"{platform}-pixel-{label}.png"
        assert hashlib.sha256(path.read_bytes()).hexdigest() == digest
        with Image.open(path) as image:
            assert image.size == (width, height)
            return image.convert("RGBA").tobytes()

    width, height = record["width"], record["height"]
    original = pixels("original", record["original"])
    assert sorted(r["index"] for r in record["regions"]) == list(range(4))
    for region in record["regions"]:
        index = region["index"]
        expected = bytearray(original)
        covered = 0
        for i, (x, y) in enumerate(CORNERS):
            left, top = math.floor(x * width), math.floor(y * height)
            right = math.ceil((x + 0.125) * width)
            bottom = math.ceil((y + 0.125) * height)
            color = TARGET if i == index else OTHER
            for row in range(top, bottom):
                offset = row * width
                expected[4 * (offset + left):4 * (offset + right)] = color * (right - left)
            covered += (right - left) * (bottom - top)
        assert pixels(index, region["masked"]) == expected, (platform, index)
        assert region["pixels"] == width * height and region["covered"] == covered
        assert region["mismatch"] == 0
    print(platform, width, height, "4/4 mặt hỏi đúng từng pixel")


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Cần chạy Python ở chế độ có assert")
    for name in ("windows", "android"):
        verify(name)
