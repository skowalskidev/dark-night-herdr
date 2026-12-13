import importlib.util
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("features", Path(__file__).with_name("features.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

BLOCK = "Intro line, not a bullet.  \n• Message field: image thumbnails, file chips.  \n• PR links and a Load badge."
TABLE = """## What each preview shows

| Feature | Preview |
|---|---|
| image thumbnails | `a.png` |
| file chips | `b.png` |
| PR links | `a.png` |

## Next
"""
README = "![a](a.png)\n![b](b.png)\n\n" + TABLE


class PreviewInventoryTests(unittest.TestCase):
    def test_every_feature_mapped_to_a_shown_preview_passes(self):
        self.assertEqual(module.preview_gaps(README, BLOCK, lambda image: True), [])
        self.assertEqual(module.inventory(README), [("image thumbnails", ["a.png"]), ("file chips", ["b.png"]), ("PR links", ["a.png"])])

    def test_a_feature_with_no_row_fails(self):
        gaps = module.preview_gaps(README, BLOCK + "  \n• Remote tags, no focus rings.", lambda image: True)
        self.assertEqual(gaps, ["'Remote tags' has no row in the preview table", "'no focus rings' has no row in the preview table"])

    def test_a_missing_or_unshown_preview_fails(self):
        self.assertIn("'file chips': b.png does not exist", module.preview_gaps(README, BLOCK, lambda image: image != "b.png"))
        self.assertIn("'file chips': b.png is not shown in README.md", module.preview_gaps(README.replace("![b](b.png)", ""), BLOCK, lambda image: True))

    def test_a_row_for_a_dropped_feature_or_no_table_fails(self):
        self.assertIn("'PR links' is in the preview table but not in the feature block", module.preview_gaps(README, BLOCK.replace("PR links and a ", ""), lambda image: True))
        self.assertEqual(module.preview_gaps("no table", BLOCK, lambda image: True), ["README.md has no 'What each preview shows' table"])

    def test_the_repo_readme_maps_every_feature(self):
        readme = (module.ROOT / "README.md").read_text()
        self.assertEqual(module.preview_gaps(readme, module.block(), lambda image: (module.ROOT / image).is_file()), [])


if __name__ == "__main__":
    unittest.main()
