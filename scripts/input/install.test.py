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

    def test_native_launch_uses_owned_app_and_explicit_recipient_without_shell(self):
        with tempfile.TemporaryDirectory() as temporary:
            home = Path(temporary)
            binary = home / ".local/state/dark-night-herdr/input/bin/Herdr Native Input.app/Contents/MacOS/HerdrInput"
            binary.parent.mkdir(parents=True)
            binary.write_bytes(b"fixture")
            with patch.object(installer, "input_state", return_value=home / ".local/state/dark-night-herdr/input"), \
                    patch.object(installer.shutil, "which", return_value="/runtime/node"), \
                    patch.object(installer.subprocess, "Popen") as launch:
                installer.open_native("fixture/t7")
                argv = launch.call_args.args[0]
                self.assertEqual(argv, [str(binary), "--root", str(installer.ROOT),
                                        "--node", "/runtime/node", "--target", "fixture/t7"])
                self.assertNotIn("shell", launch.call_args.kwargs)
                self.assertTrue(launch.call_args.kwargs["start_new_session"])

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
