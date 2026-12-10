#!/usr/bin/env python3
"""Tests for readme-check.py's verdict. Run: python3 scripts/readme-check.test.py"""
import importlib.util
import pathlib
import unittest

spec = importlib.util.spec_from_file_location("readme_check", pathlib.Path(__file__).with_name("readme-check.py"))
check = importlib.util.module_from_spec(spec)
spec.loader.exec_module(check)


class Verdict(unittest.TestCase):
    def test_mod_change_without_docs_fails(self):
        ok, reason = check.verdict(["mods/dark-night-agents/main.js"], "Agents: new row\n")
        self.assertFalse(ok)
        self.assertIn("README: unchanged, <why>", reason)

    def test_mod_change_with_readme_passes(self):
        self.assertTrue(check.verdict(["mods/background.js", "README.md"], "")[0])

    def test_mod_change_with_a_preview_passes(self):
        self.assertTrue(check.verdict(["scripts/input/backend.py", "preview-files.png"], "")[0])
        self.assertTrue(check.verdict(["themes/dark-night.json", "assets/preview.png"], "")[0])

    def test_opt_out_line_passes(self):
        ok, reason = check.verdict(["mods/sidebar.js"], "Fix a typo\n\nREADME: unchanged, internal rename only\n")
        self.assertTrue(ok)
        self.assertIn("internal rename only", reason)

    def test_opt_out_needs_a_reason_on_its_own_line(self):
        self.assertFalse(check.verdict(["mods/sidebar.js"], "README: unchanged,\n")[0])
        self.assertFalse(check.verdict(["mods/sidebar.js"], "see README: unchanged, maybe\n")[0])

    def test_tests_and_other_scripts_need_nothing(self):
        self.assertTrue(check.verdict(["mods/background.test.mjs", "scripts/settle.py", "CLAUDE.md"], "")[0])

    def test_install_script_counts(self):
        self.assertFalse(check.verdict(["scripts/install.sh"], "")[0])


if __name__ == "__main__":
    unittest.main()
