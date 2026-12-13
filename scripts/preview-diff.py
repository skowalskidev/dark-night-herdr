#!/usr/bin/env python3
"""Which previews a retake changed, without opening them.

  preview-diff.py save <dir>      copy each committed preview (git HEAD) into <dir>
  preview-diff.py compare <dir>   one line per preview in the repo:
                                    <name> same
                                    <name> changed <x,y,w,h> <percent>%
                                    <name> new
                                    <name> removed      (committed, no longer in the repo)
                                  and, for each changed one, a crop of the changed box at <dir>/<name>-changed.png

A pixel counts as changed when a channel moves by more than PIXEL; an image counts as changed when more than
SHARE of its pixels did, so a clock or the machine's live Load badge redrawing stays `same`.
Run with python3 -I (Pillow). scripts/workspace.sh --all runs both around the retake.
"""
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parent.parent
PIXEL = 40         # channel difference (0-255) below which a pixel is the same (antialiasing, compression)
SHARE = 0.001      # share of the image's pixels that must change: 0.1%, about 5,000 at 2880x1760


def previews(root=ROOT):
    return sorted(p.name for p in root.glob("preview*.png"))


def save(folder, root=ROOT):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    listed = subprocess.run(["git", "-C", str(root), "ls-tree", "--name-only", "HEAD"],
                            check=True, capture_output=True, text=True).stdout.split()
    for name in (n for n in listed if n.startswith("preview") and n.endswith(".png")):
        data = subprocess.run(["git", "-C", str(root), "show", f"HEAD:{name}"], check=True, capture_output=True).stdout
        (folder / name).write_bytes(data)


def changed_box(before, after):
    """(x, y, w, h, share) of the pixels that changed, or None when under the thresholds."""
    if before.size != after.size:
        return (0, 0, after.width, after.height, 1.0)
    diff = ImageChops.difference(before.convert("RGB"), after.convert("RGB"))
    mask = diff.convert("L").point(lambda v: 255 if v > PIXEL else 0)
    # The greyscale of an RGB difference averages the channels: check the strongest channel too.
    for band in diff.split():
        mask = ImageChops.lighter(mask, band.point(lambda v: 255 if v > PIXEL else 0))
    count = mask.histogram()[255]
    share = count / (after.width * after.height)
    if share <= SHARE:
        return None
    x0, y0, x1, y1 = mask.getbbox()
    return (x0, y0, x1 - x0, y1 - y0, share)


def compare(folder, root=ROOT):
    folder = Path(folder)
    lines = []
    for name in previews(root):
        old = folder / name
        if not old.is_file():
            lines.append(f"{name} new")
            continue
        with Image.open(old) as before, Image.open(root / name) as after:
            box = changed_box(before, after)
            if box is None:
                lines.append(f"{name} same")
                continue
            x, y, w, h, share = box
            after.crop((x, y, x + w, y + h)).save(folder / f"{Path(name).stem}-changed.png")
            lines.append(f"{name} changed {x},{y},{w},{h} {share * 100:.2f}%")
    present = set(previews(root))
    lines += [f"{p.name} removed" for p in sorted(folder.glob("preview*.png")) if p.name not in present and not p.stem.endswith("-changed")]
    return sorted(lines)


def main(argv):
    if len(argv) != 3 or argv[1] not in ("save", "compare"):
        print(__doc__.strip().splitlines()[2], file=sys.stderr)
        return 2
    if argv[1] == "save":
        save(argv[2])
    else:
        print("\n".join(compare(argv[2])))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
