import importlib.util
import subprocess
import tempfile
import unittest
from pathlib import Path

from PIL import Image, ImageDraw

spec = importlib.util.spec_from_file_location("preview_diff", Path(__file__).with_name("preview-diff.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


def image(path, boxes=(), size=(400, 300)):
    img = Image.new("RGB", size, (10, 10, 12))
    draw = ImageDraw.Draw(img)
    for box, color in boxes:
        draw.rectangle(box, fill=color)
    img.save(path)


class PreviewDiffTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name) / "repo"
        self.keep = Path(self.tmp.name) / "keep"
        self.root.mkdir()
        git = lambda *a: subprocess.run(["git", "-C", str(self.root), *a], check=True, capture_output=True)
        git("init", "-q")
        image(self.root / "preview.png")
        image(self.root / "preview-files.png")
        image(self.root / "preview-tasks.png")
        (self.root / "notes.png").write_bytes(b"not a preview")
        git("add", ".")
        git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-qm", "init")

    def tearDown(self):
        self.tmp.cleanup()

    def test_save_copies_only_the_committed_previews(self):
        image(self.root / "preview.png", [((0, 0, 399, 299), (200, 0, 0))])   # uncommitted retake
        module.save(self.keep, self.root)
        self.assertEqual(sorted(p.name for p in self.keep.iterdir()), ["preview-files.png", "preview-tasks.png", "preview.png"])
        with Image.open(self.keep / "preview.png") as kept:
            self.assertEqual(kept.getpixel((5, 5)), (10, 10, 12), "the committed image, not the retake")

    def test_same_changed_and_new_with_a_crop_of_the_changed_box(self):
        module.save(self.keep, self.root)
        image(self.root / "preview.png", [((100, 50, 159, 89), (230, 230, 230))])          # a 60x40 change
        image(self.root / "preview-files.png", [((5, 5, 7, 7), (230, 230, 230))])         # 9 px: a clock tick
        image(self.root / "preview-tasks.png", [((5, 5, 20, 20), (30, 30, 32))])          # faint: under PIXEL
        image(self.root / "preview-skills.png")
        lines = module.compare(self.keep, self.root)
        self.assertEqual(lines, [
            "preview-files.png same",
            "preview-skills.png new",
            "preview-tasks.png same",
            "preview.png changed 100,50,60,40 2.00%",
        ])
        with Image.open(self.keep / "preview-changed.png") as crop:
            self.assertEqual(crop.size, (60, 40))
        self.assertFalse((self.keep / "preview-files-changed.png").exists(), "no crop for an unchanged preview")

    def test_a_retired_preview_is_removed(self):
        module.save(self.keep, self.root)
        (self.root / "preview-files.png").unlink()
        self.assertEqual(module.compare(self.keep, self.root), [
            "preview-files.png removed", "preview-tasks.png same", "preview.png same"])

    def test_a_new_size_is_a_full_change(self):
        module.save(self.keep, self.root)
        image(self.root / "preview.png", size=(200, 100))
        self.assertIn("preview.png changed 0,0,200,100 100.00%", module.compare(self.keep, self.root))

    def test_one_strong_channel_counts(self):
        before = Image.new("RGB", (100, 100), (0, 0, 0))
        after = before.copy()
        ImageDraw.Draw(after).rectangle((0, 0, 49, 49), fill=(0, 0, 90))   # blue only: average 30, below PIXEL
        self.assertEqual(module.changed_box(before, after)[:4], (0, 0, 50, 50))


if __name__ == "__main__":
    unittest.main()
