#!/usr/bin/env python3
"""update-live.py against a stand-in repo, Herdr folder, herdr-app and ioreg: no real window."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).with_name("update-live.py")
INSTALL = """#!/usr/bin/env bash
H="$HERDR_APP_HOME"; root="$(cd "$(dirname "$0")/.." && pwd)"
if [ "$1" = --check ]; then cmp -s "$root/look" "$H/mods/dark-night-input/main.js"; exit; fi
echo "install $*" >> "$H/calls"
cp "$root/look" "$H/mods/dark-night-input/main.js"
[ ! -e "$root/breaks" ] || exit 1
"""


class UpdateLive(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.tmp)
        self.repo, self.home, bin_ = self.tmp / "repo", self.tmp / "app", self.tmp / "bin"
        (self.repo / "scripts").mkdir(parents=True)
        (self.home / "mods/dark-night-input").mkdir(parents=True)
        bin_.mkdir()
        shutil.copy(SCRIPT, self.repo / "scripts/update-live.py")
        (self.repo / "scripts/install.sh").write_text(INSTALL)
        self.live = self.home / "mods/dark-night-input/main.js"
        self.live.write_text("old")
        (self.home / "keys.json").write_text("{}")
        self.idle, self.errors = self.tmp / "idle", self.tmp / "errors"
        self.idle.write_text("60000000000")
        self.errors.write_text("[]")
        (bin_ / "herdr-app").write_text(f'#!/bin/sh\n[ -e {self.errors} ] || exit 1\necho "{{\\"errors\\": $(cat {self.errors})}}"\n')
        (bin_ / "ioreg").write_text(f'#!/bin/sh\necho "\\"HIDIdleTime\\" = $(cat {self.idle})"\n')
        for tool in bin_.iterdir():
            tool.chmod(0o755)
        self.env = dict(os.environ, HERDR_APP_HOME=str(self.home), XDG_STATE_HOME=str(self.tmp / "state"), DARK_NIGHT_PATIENCE="0",
                        PATH=f"{bin_}:{os.environ['PATH']}", GIT_CONFIG_GLOBAL="/dev/null", **{f"GIT_{who}_{what}": "t@example.invalid"
                        for who in ("AUTHOR", "COMMITTER") for what in ("NAME", "EMAIL")})
        self.git("init", "-q", "-b", "main")
        self.release("new")

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.repo), *args], check=True, env=self.env, capture_output=True)

    def release(self, look, **files):
        (self.repo / "look").write_text(look)
        for name, text in files.items():
            (self.repo / name).write_text(text)
        self.git("add", "-A")
        self.git("commit", "-q", "-m", look)
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")

    def update(self):
        result = subprocess.run([sys.executable, str(self.repo / "scripts/update-live.py")], env=self.env, capture_output=True, text=True)
        return result.returncode, result.stdout.strip()

    def test_a_newer_main_is_installed_once_without_touching_the_layout(self):
        code, said = self.update()
        self.assertEqual((code, self.live.read_text()), (0, "new"), said)
        self.assertIn("installed", said)
        self.live.write_text("changed by hand")  # only a newer main installs again
        self.assertEqual(self.update(), (0, "current"))
        self.assertEqual((self.home / "calls").read_text(), "install --no-select\n")
        self.release("newer")
        self.assertIn("installed", self.update()[1])
        self.assertEqual(self.live.read_text(), "newer")

    def test_it_waits_while_someone_types_and_when_no_window_answers(self):
        self.idle.write_text("1000000000")
        self.assertEqual(self.update(), (75, "waiting: the computer is in use, next pass tries again"))
        self.idle.write_text("60000000000")
        self.errors.unlink()
        self.assertEqual(self.update(), (75, "waiting: no Herdr window answers"))
        self.assertEqual(self.live.read_text(), "old")

    def test_only_a_clean_current_main_is_installed(self):
        (self.repo / "look").write_text("half done")
        self.assertIn("not a clean", self.update()[1])
        self.git("checkout", "-q", "look")
        self.git("switch", "-q", "-c", "work")
        self.assertIn("not a clean", self.update()[1])
        self.git("switch", "-q", "main")
        self.git("commit", "-q", "--allow-empty", "-m", "local only")
        self.assertIn("not a clean", self.update()[1])
        self.assertEqual(self.live.read_text(), "old")

    def test_a_failed_install_puts_the_old_look_back_and_is_not_repeated(self):
        self.release("bad", breaks="yes")
        code, said = self.update()
        self.assertEqual((code, self.live.read_text()), (1, "old"), said)
        self.assertIn("is back", said)
        self.assertEqual((self.home / "keys.json").read_text(), "{}")
        self.assertEqual(self.update(), (75, "waiting: this commit failed before, a newer one is tried"))
        (self.repo / "breaks").unlink()
        self.release("good")
        self.assertIn("installed", self.update()[1])

    def test_a_new_error_in_the_window_counts_as_failed_and_an_old_one_does_not(self):
        self.errors.write_text('[\\"old one\\"]'.replace("\\", ""))
        self.assertIn("installed", self.update()[1])
        self.release("shows an error")
        (self.repo / "scripts/install.sh").write_text(INSTALL + f"echo '[1]' > {self.errors}\n")
        self.git("add", "-A")
        self.git("commit", "-q", "-m", "x")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        code, said = self.update()
        self.assertEqual((code, self.live.read_text()), (1, "new"), said)

    def test_three_backups_are_kept(self):
        for look in "abcde":
            self.release(look)
            self.update()
        self.assertLessEqual(len(list((self.tmp / "state/dark-night-herdr/live").glob("before-*"))), 3)


if __name__ == "__main__":
    unittest.main()
