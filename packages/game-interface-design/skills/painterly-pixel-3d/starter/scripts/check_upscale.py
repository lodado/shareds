"""Check that a screenshot shows the low-resolution frame enlarged by a whole number.

python check_upscale.py screenshot.png --box 80 454 1812 1080 --scale 3

--box is the frame's position in device pixels (left, top, width, height). Every scale x scale block must hold
one colour. Take a lossless PNG at the device pixel ratio with the animation paused. Requires Pillow and NumPy.
"""
import argparse
import sys

import numpy as np
from PIL import Image


def uniform_share(rgb, scale):
    height, width = (side // scale * scale for side in rgb.shape[:2])
    blocks = rgb[:height, :width].reshape(height // scale, scale, width // scale, scale, 3)
    same = (blocks == blocks[:, :1, :, :1]).all(axis=(1, 3, 4))
    return same.mean() * 100


def main():
    args = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    args.add_argument("screenshot")
    args.add_argument("--box", type=int, nargs=4, required=True, metavar=("LEFT", "TOP", "WIDTH", "HEIGHT"))
    args.add_argument("--scale", type=int, required=True)
    args = args.parse_args()

    left, top, width, height = args.box
    screen = np.asarray(Image.open(args.screenshot).convert("RGB"))
    frame = screen[top : top + height, left : left + width]
    if min(left, top) < 0 or frame.shape[:2] != (height, width):
        sys.exit(f"FAIL: the box leaves the screenshot of {screen.shape[1]}x{screen.shape[0]}")
    if width % args.scale or height % args.scale:
        sys.exit(f"FAIL: {width}x{height} is not a multiple of {args.scale}")
    if (frame == frame[0, 0]).all():
        sys.exit("FAIL: one flat colour, the picture is missing")
    share = uniform_share(frame, args.scale)
    print(f"{width // args.scale}x{height // args.scale} at {args.scale}x: {share:.2f}% uniform blocks")
    sys.exit(0 if share == 100 else "FAIL: some source pixels do not cover a whole block")


if __name__ == "__main__":
    main()
