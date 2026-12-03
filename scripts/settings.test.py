import importlib.util
from pathlib import Path
import json
import subprocess
import tempfile
import unittest
spec = importlib.util.spec_from_file_location("look_settings", Path(__file__).with_name("settings.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class SettingsTests(unittest.TestCase):
    def test_retire_only_owned_silent_paths_and_preserve_other_choices(self):
        old = {"zoom": 1.3, "sounds": {"enabled": True, "done": "sounds/silent.mp3", "blocked": "custom.mp3"}}
        expected = {"zoom": 1.3, "font_size": 13, "sounds": {"enabled": True, "blocked": "custom.mp3"}}
        self.assertEqual(module.desired_settings(old, {"font_size": 13}), expected)
        self.assertEqual(old["sounds"]["done"], "sounds/silent.mp3")
        self.assertEqual(module.desired_settings(expected, {"font_size": 13}), expected)
    def test_restore_bundled_sounds_without_enabling_disabled_alerts(self):
        self.assertEqual(module.desired_settings({"sounds": {"enabled": False, "done": "sounds/silent.mp3", "blocked": "sounds/silent.mp3"}}, {}), {"sounds": {"enabled": False}})
        self.assertEqual(module.desired_settings({"sounds": {"done": "sounds/silent.mp3"}}, {}), {})
    def test_check_is_read_only_and_apply_matches_it(self):
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary)
            settings, overlay = home / "settings.json", home / "overlay.json"
            original = '{"sounds":{"done":"sounds/silent.mp3"},"zoom":1.2}'
            settings.write_text(original)
            overlay.write_text('{"font_size":13}')
            cli = str(Path(__file__).with_name("settings.py"))
            result = subprocess.run(["python3", cli, "--check", str(settings), str(overlay)], check=True, capture_output=True, text=True)
            self.assertEqual(result.stdout.strip(), "differs")
            self.assertEqual(settings.read_text(), original)
            subprocess.run(["python3", cli, str(settings), str(overlay)], check=True)
            self.assertEqual(json.loads(settings.read_text()), {"zoom": 1.2, "font_size": 13})
if __name__ == "__main__": unittest.main()
