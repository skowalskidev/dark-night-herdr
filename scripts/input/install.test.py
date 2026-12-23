#!/usr/bin/env python3
"""Check native input packaging, installation, and preservation of local settings."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import install


class InputInstallationTests(unittest.TestCase):
    def test_portable_layout_preserves_the_active_pane(self):
        tree = json.loads((install.ROOT / "layouts/dark-night.json").read_text())
        def walk(node):
            yield node
            for child in node.get("children", []):
                yield from walk(child)
        self.assertEqual(tree["title"], "Dark Night")
        wrappers = [n for n in walk(tree) if n["id"] == "dark-night-input-work"]
        pane, footer = wrappers[0]["children"]
        self.assertEqual(pane["content"]["tab"], "active")
        self.assertEqual(pane["content"]["pane"]["header"]["content"]["mod"], "pane")
        self.assertEqual(footer["content"]["mod"], install.MOD)
        self.assertEqual(footer["content"]["props"]["layoutNodeId"], footer["id"])
        self.assertEqual(footer["max"], 900, "a drag can make the message field taller than its 190px auto size")
        self.assertNotIn("root",footer["content"]["props"])
        for key, value in footer["content"]["props"]["paneFrame"].items():
            self.assertEqual(pane["content"]["pane"][key], value)
        frame = pane["content"]["pane"]
        self.assertEqual(frame["focus"], frame["border"], "a focused pane looks exactly like it does at rest")

    def test_installs_in_an_isolated_profile_and_second_run_is_read_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            profile = root / "profile"
            profile.mkdir()
            keys = profile / "keys.json"
            keys.write_text('{"terminal":{"cmd-v":"terminal.paste"},"layout:other":{"cmd-k":"keep"}}')
            original_keys = keys.read_bytes()
            module = profile / "mods" / install.MOD / "main.js"
            module.parent.mkdir(parents=True)
            module.write_bytes(b"previous module")
            custom_state = profile / "layouts/.state/dark-night.json"
            custom_state.parent.mkdir(parents=True)
            custom_state.write_text('{"theme":"keep","nodes":{"sidebar":{"size":{"px":320}}}}')
            state = root / "state"
            cache = state / "dark-night-herdr/input/bin"
            cache.mkdir(parents=True)
            for name in install.BINARIES:
                binary = cache / name
                binary.write_text("#!/bin/sh\n")
                binary.chmod(0o700)
            with patch.dict(os.environ, XDG_STATE_HOME=str(state)), patch.object(install.subprocess, "run") as run:
                with self.assertRaises(ValueError):
                    install.install(profile, check=True)
                self.assertEqual(list(profile.rglob("*.bak.*")), [])
                self.assertEqual(module.read_bytes(), b"previous module")
                self.assertTrue(install.install(profile))
                self.assertFalse(install.install(profile))
                self.assertFalse(install.install(profile, check=True))
                run.assert_called_once()
                backups = list(profile.rglob("*.bak.*"))
                self.assertCountEqual([p.read_bytes() for p in backups], [original_keys, b"previous module"])
                self.assertTrue(all(p.stat().st_mode & 0o777 == 0o600 for p in backups))
                helper = cache / "clipboard"
                helper.unlink()
                helper.symlink_to(cache / "font-metrics")
                with self.assertRaisesRegex(ValueError, "Unsafe helper"):
                    install.install(profile, check=True)
            self.assertEqual(json.loads(keys.read_text()), {
                "terminal":{}, "global":{"cmd-v":"terminal.paste"}, "layout:other":{"cmd-k":"keep"},
                "layout:dark-night":{"cmd-v":"dark-night-input.paste","cmd-shift-j":"dark-night-input.focus","cmd-shift-a":"dark-night-input.attach"}})
            self.assertEqual(json.loads(custom_state.read_text())["theme"], "keep")
            mod = profile / "mods" / install.MOD
            for name in install.HELPERS:
                self.assertEqual((mod / name).read_bytes(), (install.ROOT / "mods" / name).read_bytes(), name)
                self.assertEqual((install.ROOT / "mods" / install.MOD / name).read_bytes(),
                                 (install.ROOT / "mods" / name).read_bytes(), "mod copy drifted: " + name)
            self.assertFalse((mod / "fuzzy.js").exists())
            for name in install.ICONS:
                self.assertTrue((mod / name).read_text().startswith("<svg"), name)
            self.assertEqual(json.loads((mod / "runtime.json").read_text())["root"],str(install.ROOT))


if __name__ == "__main__":
    unittest.main()
