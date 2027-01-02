"""Extract a master palette from approved look-dev frames.

python fit_palette.py --colours 80 --out pier.palette.js frame1.png frame2.png frame3.png

Capture the frames with the palette LUT switched off. Fits with the same error differ by several steps of luma, so it
makes --tries of them and keeps the one that moves the values of the frames least. A .js output is a module that
exports the list for a recipe; any other name gets JSON. Also prints the eight colours that cover most of the frames:
run it with --colours 8 on a reference to name its material colours. Requires Pillow and NumPy.
"""
import argparse
import json

import numpy as np
from PIL import Image

HUE_WEIGHT = 2.3  # multiplies OKLab a and b; use the squared value in the LUT search
COUNT_POWER = 0.45  # compresses pixel counts so small accents keep a cluster
LUMA = np.array([0.299, 0.587, 0.114]) * 255
MARKS = [5, 25, 50, 75, 95]
DARK = 45  # the same limit as in measure.py

TO_LMS = np.array(
    [
        [0.4122214708, 0.5363325363, 0.0514459929],
        [0.2119034982, 0.6806995451, 0.1073969566],
        [0.0883024619, 0.2817188376, 0.6299787005],
    ]
)
TO_LAB = np.array(
    [
        [0.2104542553, 0.7936177850, -0.0040720468],
        [1.9779984951, -2.4285922050, 0.4505937099],
        [0.0259040371, 0.7827717662, -0.8086757660],
    ]
)


def oklab(srgb):
    linear = np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)
    return np.cbrt(linear @ TO_LMS.T) @ TO_LAB.T


def srgb(lab):
    linear = ((lab @ np.linalg.inv(TO_LAB).T) ** 3) @ np.linalg.inv(TO_LMS).T
    linear = np.clip(linear, 0, 1)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * linear ** (1 / 2.4) - 0.055)


def histogram(paths):
    pixels = np.concatenate([np.asarray(Image.open(p).convert("RGB")).reshape(-1, 3) for p in paths])
    cell = (pixels // 4).astype(np.int64)
    _, index, counts = np.unique(cell @ [4096, 64, 1], return_inverse=True, return_counts=True)
    colours = np.stack([np.bincount(index, pixels[:, i]) / counts for i in range(3)], 1) / 255
    keep = counts > 1
    return colours[keep], counts[keep]


def closest(points, centres):
    return ((centres**2).sum(1) - 2 * points @ centres.T).argmin(1)


def fit(colours, counts, k, seed, rounds=60):
    """The centres, which of them each colour goes to, and the weighted mean error."""
    scale = np.array([1, HUE_WEIGHT, HUE_WEIGHT])
    points, weights = oklab(colours) * scale, counts.astype(float) ** COUNT_POWER
    random = np.random.default_rng(seed)
    centres = [points[np.argmax(weights)]]
    nearest = ((points - centres[0]) ** 2).sum(1)
    while len(centres) < k:  # seeding by distance gives rare hues their own cluster
        chance = nearest * weights
        centres.append(points[random.choice(len(points), p=chance / chance.sum())])
        nearest = np.minimum(nearest, ((points - centres[-1]) ** 2).sum(1))
    centres = np.array(centres)
    for _ in range(rounds):
        owner = closest(points, centres)
        for c in range(k):
            mine = owner == c
            if mine.any():
                centres[c] = np.average(points[mine], axis=0, weights=weights[mine])
    owner = closest(points, centres)
    error = np.average(np.sqrt(((points - centres[owner]) ** 2).sum(1)), weights=weights)
    return np.round(srgb(centres / scale) * 255) / 255, owner, error


def values(colours, counts):
    """Luma percentiles of the frames and, last, the share of their pixels that is too dark to read."""
    luma = colours @ LUMA
    order = luma.argsort()
    covered = counts[order].cumsum() / counts.sum() * 100
    return np.append(luma[order][np.searchsorted(covered, MARKS)], counts[luma < DARK].sum() / counts.sum() * 100)


def best(colours, counts, k, tries):
    wanted = values(colours, counts)
    fits = [fit(colours, counts, k, seed) for seed in range(tries)]
    return min(fits, key=lambda made: np.abs(values(made[0][made[1]], counts) - wanted).max())


def module(names, per_row=12):
    rows = [" ".join(names[i : i + per_row]) for i in range(0, len(names), per_row)]
    note = f"// {len(names)} colours fitted by fit_palette.py. Fit them again rather than edit one by hand.\n"
    return note + "export default `\n  " + "\n  ".join(rows) + "\n`\n  .trim()\n  .split(/\\s+/)\n"


def main():
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("frames", nargs="+")
    args.add_argument("--colours", type=int, default=80)
    args.add_argument("--out", default="palette.json")
    args.add_argument("--tries", type=int, default=12)
    args = args.parse_args()

    colours, counts = histogram(args.frames)
    if len(colours) < args.colours:
        raise SystemExit(f"the frames hold {len(colours)} colours, fewer than {args.colours}: shoot them without a palette")
    centres, owner, error = best(colours, counts, args.colours, args.tries)
    shares = np.bincount(owner, counts, args.colours) / counts.sum()
    levels = {}
    for level, share in zip(map(tuple, np.round(centres * 255).astype(int)), shares):
        levels[level] = levels.get(level, 0) + share
    ordered = sorted(levels, key=lambda c: 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2])
    names = ["#%02x%02x%02x" % c for c in ordered]
    with open(args.out, "w", encoding="utf-8") as file:
        file.write(module(names) if args.out.endswith(".js") else json.dumps(names, indent=1))
    print(f"{len(names)} colours, weighted mean error {error:.4f}, the best of {args.tries} fits, written to {args.out}")
    for name, seen in (("frames", colours), ("palette", centres[owner])):
        *marks, dark = values(seen, counts).round().astype(int).tolist()
        print(f"{name:8} luma p5/p25/p50/p75/p95 {marks}, {dark}% of the pixels under {DARK}")
    largest = sorted(levels, key=levels.get, reverse=True)[:8]
    print("largest: " + ", ".join("#%02x%02x%02x %.0f%%" % (*c, 100 * levels[c]) for c in largest))


if __name__ == "__main__":
    main()
