#!/usr/bin/env python3
"""The input footer preserves terminal controls and follows the selected space."""
import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
import tempfile
import os
import subprocess

spec = importlib.util.spec_from_file_location("installer", Path(__file__).with_name("install.py"))
installer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(installer)


class InputLayoutTests(unittest.TestCase):
    def test_footer_is_below_terminal_without_replacing_controls(self):
        original = {"id": "root", "type": "row", "children": [
            {"id": "sidebar", "type": "block", "content": {"mod": "spaces"}},
            {"id": "work", "type": "column", "children": [
                {"id": "tabs", "type": "block", "content": {"mod": "tabs"}},
                {"id": "terminal", "type": "block", "content": {"tab": "active", "pane": {"header": {"content": {"mod": "pane"}}}}}]}]}
        result = installer.input_layout(original, Path("/example/install"))
        work = result["children"][1]["children"]
        self.assertEqual(work[0], original["children"][1]["children"][0])
        terminal, footer = work[1]["children"]
        self.assertEqual(terminal, original["children"][1]["children"][1])
        self.assertEqual(footer["id"], "pi-input")
        self.assertEqual(footer["children"][0]["content"]["props"]["root"], "/example/install")
        self.assertEqual(installer.input_layout(result, Path("/example/install")), result)
        self.assertNotIn("pi-input", str(original))

    def test_native_outline_uses_the_original_pane_style(self):
        frame = {"radius": 10, "border": {"width": 1, "color": "border"},
                 "focus": {"width": 1, "color": "accent"}}
        terminal = {"id": "terminal", "type": "block", "content": {"agent": "focused", "pane": frame}}
        original = {"id": "root", "type": "column", "children": [terminal]}
        tree = installer.input_layout(original, Path("/fixture/install"), "native")
        body, field = tree["children"][0]["children"]
        self.assertEqual(body, terminal)
        self.assertEqual(field["content"]["props"]["paneFrame"], frame)

    def test_native_entry_selects_inline_layout_without_spawning_a_window(self):
        with patch.object(installer.subprocess, "run") as run, patch.object(installer.subprocess, "Popen") as spawn:
            installer.open_native("fixture/t7")
            self.assertEqual(run.call_args_list[0].args[0][:3], ["herdr-app", "do", "agent.focus"])
            self.assertEqual(run.call_args_list[1].args[0], ["herdr-app", "do", "layout.switch", '{"name": "dark-night-native-input"}'])
            spawn.assert_not_called()

    def test_native_input_is_one_docked_field_with_no_separate_window_or_header(self):
        original = {"id": "root", "type": "column", "children": [{"id": "terminal", "type": "block", "content": {"tab": "active"}}]}
        native = installer.input_layout(original, Path("/example/install"), "native")
        terminal, field = native["children"][0]["children"]
        self.assertEqual(terminal, original["children"][0])
        self.assertEqual(field["content"]["mod"], "native-input")
        self.assertNotIn("children", field)
        self.assertEqual(field["max"], 190)
        helpers = installer.MOD_HELPERS["native-input"]
        for name in ("skill-index.js","pi-fuzzy.js","pi-fuzzy.LICENSE"):
            self.assertIn(name, helpers)
            self.assertTrue((installer.ROOT / "mods" / name).is_file())
        self.assertLessEqual(field["size"]["px"], 44)
        self.assertEqual(installer.input_layout(native, Path("/example/install"), "native"), native)
        pi = installer.input_layout(original, Path("/example/install"))
        self.assertEqual(installer.input_layout(pi, Path("/example/install"), "native"), native)
        self.assertEqual(installer.input_layout(native, Path("/example/install")), pi)

    def test_trial_layout_keeps_clicked_sizes_and_existing_trial_preferences(self):
        import json
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary)
            state = home / "layouts/.state"
            state.mkdir(parents=True)
            (state / "source.json").write_text(json.dumps({"nodes": {"sidebar": {"size": {"px": 380}}, "root": {"font_size": 15}, "gone": {"hidden": True}}}))
            (state / "trial.json").write_text(json.dumps({"nodes": {"sidebar": {"size": {"px": 410}}}}))
            tree = {"id": "root", "children": [{"id": "sidebar"}, {"id": "terminal"}]}
            installer.write_trial_layout(home, "trial", tree, "source")
            current = json.loads((state / "trial.json").read_text())
            self.assertEqual(current["file"], tree)
            self.assertEqual(current["nodes"], {"sidebar": {"size": {"px": 410}}, "root": {"font_size": 15}})

    def test_trial_dispatch_leaves_existing_look_and_notifications_untouched(self):
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary)
            fake_bin = home / "bin"
            fake_bin.mkdir()
            app = home / "app"
            app.mkdir()
            settings = app / "settings.json"
            settings.write_text('{"sentinel":"keep-current-look"}')
            log = home / "calls"
            python = fake_bin / "python3"
            python.write_text('#!/bin/sh\nprintf "%s\\n" "$@" > "$PROBE_LOG"\n')
            python.chmod(0o700)
            environment = dict(os.environ, PATH=str(fake_bin) + os.pathsep + os.environ["PATH"],
                               HERDR_APP_HOME=str(app), PROBE_LOG=str(log))
            for mode, operation in [("--input-trial", "install"), ("--check-input-trial", "check")]:
                subprocess.run(["bash", str(installer.ROOT / "scripts/install.sh"), mode],
                               env=environment, check=True, capture_output=True)
                self.assertEqual(log.read_text().splitlines(), [str(installer.ROOT / "scripts/input/install.py"),
                                                               operation, "--app-home", str(app)])
                self.assertEqual(settings.read_text(), '{"sentinel":"keep-current-look"}')
                self.assertEqual(sorted(p.name for p in app.iterdir()), ["settings.json"])

    def test_layout_without_terminal_refuses_instead_of_replacing_other_blocks(self):
        with self.assertRaisesRegex(ValueError, "no active terminal"):
            installer.input_layout({"id": "root", "type": "block", "content": {"mod": "files"}}, Path("/example/install"))


if __name__ == "__main__":
    unittest.main()
