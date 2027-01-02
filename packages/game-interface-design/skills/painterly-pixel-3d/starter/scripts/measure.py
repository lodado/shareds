"""Measure a frame against the visual targets in the art bible.

python measure.py frame.png [--ref reference.png] [--ids ids.png] [--width 640] [--check]

The frame is measured pixel by pixel and the reference at the width of the frame. --width resamples the frame
first: for a reference that is measured on its own. --ids is a capture of the same frame where every character has
its own flat grey or colour on black. --check holds a finished frame against the limits below and exits 1 when it
misses one.
Requires Pillow and NumPy.
"""
import argparse

import numpy as np
from PIL import Image

LUMA = np.array([0.299, 0.587, 0.114])
DARK = 45  # below this luma a shape stops being readable
ORPHAN = 48  # RGB sum: a pixel this far from all eight neighbours is noise
BLOCK, CALM = 16, 12  # a block of 16 x 16 pixels whose luma deviates by less than 12 gives the eye a rest
SMALL = 120  # a character that shows fewer pixels than this has no silhouette to measure

LIMITS = {
    f"pixels under luma {DARK} %": ("at most", 30),
    "calm blocks %": ("at least", 25),
    "orphan pixels %": ("at most", 1),
    "colours": ("at most", 96),
}
ADVICE = {
    "calm blocks %": "20 will do where tiled roofs fill the frame",
    "colours": "as expected until a palette is fitted",
}
STEP, MEDIAN = 18, 30  # silhouette step of every character, and of the one in the middle


def load(path, width=None):
    image = Image.open(path).convert("RGB")
    if width and image.width != width:
        image = image.resize((width, round(image.height * width / image.width)), Image.LANCZOS)
    return np.asarray(image).astype(float)


def saturation(rgb):
    high = rgb.max(2)
    return np.where(high > 0, (high - rgb.min(2)) / np.maximum(high, 1e-6), 0)


def orphans(rgb):
    centre = rgb[1:-1, 1:-1]
    height, width = rgb.shape[:2]
    lone = np.ones(centre.shape[:2], bool)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy or dx:
                other = rgb[1 + dy : height - 1 + dy, 1 + dx : width - 1 + dx]
                lone &= np.abs(centre - other).sum(2) > ORPHAN
    return lone.mean() * 100


def calm(luma):
    rows, columns = (side // BLOCK for side in luma.shape)
    blocks = luma[: rows * BLOCK, : columns * BLOCK].reshape(rows, BLOCK, columns, BLOCK)
    return (blocks.std(axis=(1, 3)) < CALM).mean() * 100


def frame_stats(rgb):
    luma = rgb @ LUMA
    return {
        "luma p5/p25/p50/p75/p95": np.percentile(luma, [5, 25, 50, 75, 95]).round().astype(int).tolist(),
        f"pixels under luma {DARK} %": round(float((luma < DARK).mean() * 100), 1),
        "saturation p5/p50/p95": np.percentile(saturation(rgb), [5, 50, 95]).round(2).tolist(),
        "local contrast": round(float(np.abs(np.diff(rgb, axis=1)).sum(2).mean()), 1),
        "calm blocks %": round(float(calm(luma)), 1),
        "orphan pixels %": round(float(orphans(rgb)), 2),
        "colours": len(np.unique(rgb.reshape(-1, 3), axis=0)),
    }


def silhouette_step(luma, mask, others):
    """Mean luma difference between a border pixel and the background two pixels outside the silhouette."""
    # A rim three pixels wide that counts as taken: outside the picture there is no background to compare with.
    luma, mask, others = np.pad(luma, 3), np.pad(mask, 3), np.pad(others, 3, constant_values=True)
    steps = []
    for axis in (0, 1):
        for side in (1, -1):
            edge = mask & ~np.roll(mask, -side, axis) & ~np.roll(others, -3 * side, axis)
            steps.append(np.abs(luma - np.roll(luma, -3 * side, axis))[edge])
    joined = np.concatenate(steps)
    return float(joined.mean()) if joined.size else float("nan")


def figures(rgb, ids):
    """One row per character, left to right: centre, height, silhouette step, whether the frame cuts it.

    And the number of those too small to measure.
    """
    luma = rgb @ LUMA
    keys = ids[..., 0] * 65536 + ids[..., 1] * 256 + ids[..., 2]
    everyone = keys > 0
    rows, small = [], 0
    for key in np.unique(keys[everyone]):
        mask = keys == key
        if mask.sum() < SMALL:
            small += 1
            continue
        ys, xs = np.where(mask)
        cut = ys.min() == 0 or xs.min() == 0 or ys.max() == luma.shape[0] - 1 or xs.max() == luma.shape[1] - 1
        centre = (int(xs.mean()), int(ys.mean()))
        rows.append((centre, int(np.ptp(ys) + 1), round(silhouette_step(luma, mask, everyone), 1), bool(cut)))
    return sorted(rows), small


class Report:
    """Prints one row per measurement, with a verdict when one is wanted, and remembers what missed its limit."""

    def __init__(self, check):
        self.check, self.missed = check, []

    def row(self, name, text, value=0, word=None, limit=0):
        line = f"{name:26} {text}"
        if self.check and word:
            good = value <= limit if word == "at most" else value >= limit
            line = f"{line:68} {'PASS' if good else 'FAIL'}, {word} {limit}"
            if not good:
                self.missed.append(name)
                line += f" ({ADVICE[name]})" if name in ADVICE else ""
        print(line)


def main():
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("frame")
    args.add_argument("--ref")
    args.add_argument("--ids")
    args.add_argument("--width", type=int)
    args.add_argument("--check", action="store_true")
    args = args.parse_args()

    rgb = load(args.frame, args.width)
    report = Report(args.check)
    table = {"frame": frame_stats(rgb)}
    if args.ref:
        table["reference"] = frame_stats(load(args.ref, rgb.shape[1]))
    for name, value in table["frame"].items():
        text = "  ".join(f"{who}: {row[name]}" for who, row in table.items())
        report.row(name, text, value, *LIMITS.get(name, ()))
    if args.ids:
        ids = np.asarray(Image.open(args.ids).convert("RGB")).astype(int)
        if ids.shape[:2] != rgb.shape[:2]:
            raise SystemExit("the id capture and the frame must have the same size")
        rows, small = figures(rgb, ids)
        for (x, y), height, step, cut in rows:
            text = f"{height} px visible{', cut by frame' if cut else ''}, silhouette step {step}"
            report.row(f"character at {x:3},{y:3}", text, step, "at least", STEP)
        if rows:
            middle = float(np.median([row[2] for row in rows]))
            report.row("silhouette step, median", f"{middle:.1f}", middle, "at least", MEDIAN)
        if small:
            print(f"not measured: {small} characters that show fewer than {SMALL} pixels")
    if report.missed:
        raise SystemExit(f"{len(report.missed)} missed: {', '.join(report.missed)}")


if __name__ == "__main__":
    main()
