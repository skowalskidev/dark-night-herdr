#!/usr/bin/env python3
"""Exercise the composer's public adapter protocol in an isolated personal home."""
import json
import os
import stat
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ADAPTER = Path(__file__).with_name("backend.py")
PNG = b"\x89PNG\r\n\x1a\n" + b"fixture"


class ComposerTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.hc = self.home / "fake-hc"
        self.log = self.home / "calls"
        self.hc.write_text("""#!/usr/bin/env python3
import json, os, sys
from pathlib import Path
args = sys.argv[1:]
with open(os.environ['HC_LOG'], 'a') as f:
    print(json.dumps(args), file=f)
action = args[0]
if action == 'get':
    name = os.environ.get('HC_FOREGROUND', 'example')
    print(json.dumps(dict(address=args[-1].split('/')[-1], state='live',
                          status=dict(app=os.environ.get('HC_APP','example'), state='idle'),
                          foreground=dict(name=name, argv=json.loads(os.environ.get('HC_ARGV',json.dumps([name])))))))
elif action == 'put':
    print(json.dumps(dict(path='/remote/copied.png', bytes=Path(args[-1]).stat().st_size)))
elif action == 'send':
    print('{"turn":1}')
sys.exit(1 if os.environ.get('HC_FAIL') == action else 0)
""")
        self.hc.chmod(0o700)
        self.env = dict(os.environ, HERDR_HC=str(self.hc), HC_LOG=str(self.log))
        self.src = self.home / "pasted image.png"
        self.src.write_bytes(PNG)

    def call(self, action, *args, data=None, fail=False):
        argv = [sys.executable, str(ADAPTER), action, "--home", str(self.home), *args]
        if data is not None:
            argv.append("--input-json")
        proc = subprocess.run(argv, env=self.env, input=json.dumps(data), capture_output=True, text=True)
        self.assertEqual(proc.returncode, int(fail), (proc.stdout, proc.stderr))
        self.assertFalse(proc.stderr)
        return json.loads(proc.stdout)

    def calls(self):
        return [json.loads(line) for line in self.log.read_text().splitlines()] if self.log.exists() else []

    def skill(self, folder, name, desc):
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "SKILL.md").write_text(f"---\nname: {name}\ndescription: >\n  {desc}\n---\nbody")

    def test_private_request_directories_are_per_view(self):
        dirs = [Path(self.call("request-folder")["destination"]) for _ in range(2)]
        self.assertNotEqual(*dirs)
        for folder in dirs:
            self.assertEqual(folder.parent, self.home / ".local/state/dark-night-herdr/input/requests")
            self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
        self.assertFalse(self.calls())

    def test_explicit_home_isolates_global_xdg_state(self):
        xdg = self.home / "xdg"
        self.env["XDG_STATE_HOME"] = str(xdg)
        self.call("history","--session","t1")
        self.assertFalse(xdg.exists())
        proc = subprocess.run([sys.executable,str(ADAPTER),"capture-folder","--session","t1"],
                              env=self.env,check=True,capture_output=True,text=True)
        folder = Path(json.loads(proc.stdout)["destination"])
        self.assertEqual(folder.parent,xdg / "dark-night-herdr/input/t1")

    def test_appearance_tracks_the_shown_root_and_live_size(self):
        app_home = self.home / "profile"
        layouts = app_home / "layouts"
        (layouts / ".state").mkdir(parents=True)
        fonts = app_home / "fonts"
        mod_fonts = app_home / "mods/theme/fonts"
        fonts.mkdir()
        mod_fonts.mkdir(parents=True)
        settings = app_home / "settings.json"
        settings.write_text(json.dumps(dict(font="Fixture Mono", font_size=10, font_weight=320,
                                             font_ligatures=True, terminal_line_height=1.1)))
        primary = layouts / "custom.json"
        primary.write_text(json.dumps(dict(id="root", font="Layout Mono", font_size=12,
                                           font_weight=620, font_ligatures=False,
                                           children=[dict(font="Pane decoration")])))
        # A saved click and zoom are already resolved in the running window's status.
        (layouts / ".state/custom.json").write_text(json.dumps(
            dict(nodes=dict(root=dict(font_size=15)), file=dict(id="root",font_size=12))))
        app = self.home / "fake-app"
        app.write_text("#!/usr/bin/env python3\nimport os,sys\nassert sys.argv[1:] == ['status']\n"
                       "print(os.environ['APP_STATUS'])\n")
        app.chmod(0o700)
        self.env.update(HERDR_APP=str(app), HERDR_APP_HOME=str(app_home),
                        APP_STATUS=json.dumps(dict(layout="custom",font_size=18,zoom=1.2)))
        self.assertEqual(self.call("appearance"), dict(font="Layout Mono",font_size=18,
                         font_weight=620,font_ligatures=True,terminal_line_height=1.1,font_fallback="JetBrains Mono",
                         font_directories=[str(fonts),str(mod_fonts)]))
        primary.write_text('{"id":"root","font_size":20,"terminal_line_height":1.45}')
        self.env["APP_STATUS"] = json.dumps(dict(layout="custom",font_size=24,zoom=1.2))
        current = self.call("appearance")
        self.assertEqual((current["font"],current["font_weight"],current["terminal_line_height"],
                          current["font_size"]),("Fixture Mono",320,1.45,24))
        settings.write_text('{"font":"New Mono"}')
        current = self.call("appearance")
        self.assertEqual((current["font"], current["font_ligatures"],current["font_weight"]),
                         ("New Mono", False, 500))
        primary.write_text('{"id":"root"}')
        settings.write_text('{}')
        current = self.call("appearance")
        self.assertEqual((current["font"], current["font_weight"], current["font_ligatures"],
                          current["terminal_line_height"]), ("JetBrains Mono", 500, False, 1.0))
        helper = self.home / ".local/state/dark-night-herdr/input/bin/font-metrics"
        helper.parent.mkdir(parents=True)
        helper.write_text("#!/usr/bin/env python3\nimport sys,json\nstyle=json.load(sys.stdin)\n"
                          "assert 'window_bounds' not in style and style['bundled_fonts'].endswith('assets/input-fonts')\n"
                          "print(json.dumps(dict(scale=2, row_height=22, cell_width=8,resolved_font=style['font'])))\n")
        helper.chmod(0o700)
        measured = self.call("appearance", data={"window_bounds":{"x":50,"y":10,"width":100,"height":80}})
        self.assertEqual((measured["row_height"], measured["cell_width"], measured["scale"]), (22,8,2))
        self.assertFalse(self.calls())

    def test_stalled_core_command_has_a_deadline_and_preserves_delivery_uncertainty(self):
        import importlib.util
        from unittest.mock import patch
        spec = importlib.util.spec_from_file_location("input_backend", ADAPTER)
        backend = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(backend)
        with patch.object(backend.subprocess, "run", side_effect=subprocess.TimeoutExpired("hc", 90)) as run:
            with self.assertRaisesRegex(ValueError, "Delivery unconfirmed"):
                backend.command_json(["hc", "send"], "Delivery unconfirmed. Check the terminal before resending.")
            self.assertIsInstance(run.call_args.kwargs["timeout"], (int, float))
            self.assertGreater(run.call_args.kwargs["timeout"], 60)

    def test_active_target_and_native_capture_folder(self):
        app = self.home / "fake-app"
        app.write_text("#!/usr/bin/env python3\nimport sys\nassert sys.argv[1:] == ['status']\n"
                       "print('{\"agent\":\"fixture/t7\"}')\n")
        app.chmod(0o700)
        self.env["HERDR_APP"] = str(app)
        self.assertEqual(self.call("target"), {"target": "fixture/t7"})
        self.assertEqual(self.calls(), [["get","--json","fixture/t7"]])
        self.env["HC_FOREGROUND"] = "zsh"
        self.call("target",fail=True)
        folder = Path(self.call("capture-folder","--session","fixture/t7")["destination"])
        self.assertEqual(stat.S_IMODE(folder.stat().st_mode), 0o700)
        self.assertTrue(folder.is_relative_to(self.home / ".local/state/dark-night-herdr/input/fixture%2Ft7"))
        self.assertFalse(any(a[0] == "send" for a in self.calls()))

    def test_runtime_discovery(self):
        root = self.home / ".agents/skills"
        plugin = root / "arbitrary"
        manifest = plugin / ".claude-plugin/plugin.json"
        manifest.parent.mkdir(parents=True)
        manifest.write_text(json.dumps(dict(name="first", skills="./.special")))
        self.skill(plugin / ".special/nested/example", "tool", "early description")
        alias = self.home / ".claude/skills"
        alias.mkdir(parents=True)
        (alias / "alias").symlink_to(plugin / ".special/nested/example")
        (plugin / "cycle").symlink_to(root)
        self.skill(alias / "nested/personal", "personal", "plain")
        rows = self.call("skills")["skills"]
        self.assertEqual([r["name"] for r in rows], ["first:tool", "personal"])
        new = root / "example-pack"
        (new / ".codex-plugin").mkdir(parents=True)
        (new / ".codex-plugin/plugin.json").write_text('{"name":"example-pack"}')
        self.skill(new / "skills/new", "new", "added live")
        self.skill(plugin / ".special/nested/example", "tool", "changed live")
        rows = self.call("skills")["skills"]
        self.assertEqual({r["name"]:r["description"] for r in rows},
                         {"first:tool":"changed live", "personal":"plain", "example-pack:new":"added live"})

    def test_capture_and_history(self):
        item, = self.call("attach", data=dict(session="t1", attachments=[str(self.src)]))["attachments"]
        self.src.unlink()
        path = Path(item["path"])
        self.assertEqual(path.read_bytes(), PNG)
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        for parent in path.parents:
            self.assertEqual(stat.S_IMODE(parent.stat().st_mode), 0o700)
            if parent.name == "input":
                break
        self.assertFalse(self.calls())
        self.assertEqual(self.call("send", data=dict(session="t1", target="t1", text="-draft\nnext",
                                                     attachments=[item])), {"sent":True})
        self.assertEqual(self.calls()[-1], ["send","--json","--","t1","-draft\nnext\n" + str(path)])
        entry, = self.call("history","--session","t1")["history"]
        self.assertEqual(entry["attachments"], [item])
        self.assertEqual(entry["text"], "-draft\nnext")
        self.assertEqual(self.call("history","--session","t2"), {"history":[]})
        self.assertEqual(stat.S_IMODE((self.home/".local/state/dark-night-herdr/input/t1/history.json").stat().st_mode),0o600)

    def test_history_cap_and_session_isolation(self):
        self.call("history", "--session", "t1")
        history = self.home / ".local/state/dark-night-herdr/input/t1/history.json"
        history.write_text(json.dumps([dict(text=str(n), attachments=[], target="t1") for n in range(100)]))
        self.call("send", data=dict(target="t1",session="t1",text="latest"))
        entries = self.call("history","--session","t1")["history"]
        self.assertEqual([len(entries),entries[0]["text"],entries[-1]["text"]],[100,"1","latest"])
        item, = self.call("attach","--session","t1/t2",str(self.src))["attachments"]
        before = self.calls()
        self.call("send",data=dict(session="t1",target="t1",text="draft",attachments=[item]),fail=True)
        self.assertEqual(self.calls(), before)

    def test_invalid_submits_never_send(self):
        for data in [dict(text=" ",target="t1"), dict(text="\x1b[A",target="t1"),
                     dict(text="hi",target="t2"), dict(text="hi",target="t1",attachments=[str(self.src)])]:
            self.call("send", data=dict(session="t1", **data), fail=True)
        self.assertFalse(self.calls())
        for process in ("zsh","vim"):
            self.env["HC_FOREGROUND"] = process
            self.call("send","--session","t1","--target","t1","--text","draft",fail=True)
        self.assertEqual([a[0] for a in self.calls()],["get","get"])

    def test_version_named_agent_and_shell_guard(self):
        launcher = str(self.home / ".local/share/claude/versions/2.1.335")
        self.env.update(HC_FOREGROUND="2.1.335", HC_APP="claude-code", HC_ARGV=json.dumps([launcher]))
        payload = dict(target="t1", session="t1", text="draft")
        self.assertTrue(self.call("send", data=payload)["sent"])
        self.env.update(HC_FOREGROUND="zsh", HC_ARGV=json.dumps(["zsh", launcher]))
        self.call("send", data=payload, fail=True)
        self.assertEqual([c[0] for c in self.calls()], ["get","send","get"])

    def test_paste_and_submit_indented_multiline_text(self):
        text = "if ok:\r\n\tfirst()\r\tsecond()"
        normalized = "if ok:\n\tfirst()\n\tsecond()"
        helper = self.home / "clipboard"
        helper.write_text("#!/usr/bin/env python3\nprint(" + repr(json.dumps(dict(text=text))) + ")\n")
        helper.chmod(0o700)
        self.env["HERDR_CLIPBOARD"] = str(helper)
        self.assertEqual(self.call("paste", "--session", "t1")["text"], normalized)
        self.call("send", data=dict(target="t1", session="t1", text=text))
        self.assertEqual(self.calls()[-1][-1], normalized)
        self.assertEqual(self.call("history","--session","t1")["history"][0]["text"], normalized)

    def test_thumbnail_keeps_original_and_rejects_external_files(self):
        app_home = self.home / "profile"
        self.env["HERDR_APP_HOME"] = str(app_home)
        data = app_home / "data"
        data.mkdir(parents=True)
        data.chmod(0o750)
        original, = self.call("attach","--session","t1",str(self.src))["attachments"]
        helper = self.home / "thumb-helper"
        helper.write_text("""#!/usr/bin/env python3
import json,sys
from pathlib import Path
assert sys.argv[1] == '--thumbnail' and sys.argv[3] == '--destination'
source = Path(sys.argv[2])
dest = Path(sys.argv[4])/'thumb.png'
dest.write_bytes(source.read_bytes())
expanded = Path(sys.argv[4])/'expanded.png'
expanded.write_bytes(source.read_bytes())
print(json.dumps(dict(attachments=[dict(path=str(source),thumbnail=str(dest),preview=str(expanded),width=200,height=100)])))
""")
        helper.chmod(0o700)
        self.env["HERDR_CLIPBOARD"] = str(helper)
        image, = self.call("preview",data=dict(session="t1",attachments=[original["path"]]))["attachments"]
        self.assertEqual((image["path"],image["name"],image["width"],image["height"]),
                         (original["path"],original["name"],200,100))
        self.assertEqual(stat.S_IMODE(Path(image["thumbnail"]).stat().st_mode),0o600)
        self.assertEqual(Path(image["preview"]), Path(image["thumbnail"]).with_name("expanded.png"))
        for key in ("thumbnail","preview"):
            asset = Path(image[key + "_asset"])
            self.assertEqual(asset.parent, Path("data/native-input-previews/t1"))
            self.assertEqual((app_home / asset).resolve(), Path(image[key]))
            self.assertEqual(stat.S_IMODE((app_home / asset.parent).stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(data.stat().st_mode), 0o750)
        helper.write_text(helper.read_text().replace("preview=str(expanded)", "preview=str(source)"))
        self.call("preview",data=dict(session="t1",attachments=[original["path"]]),fail=True)
        self.call("preview",data=dict(session="t2",attachments=[original["path"]]),fail=True)
        data.rename(app_home / "real-data")
        data.symlink_to(app_home / "real-data", target_is_directory=True)
        failure = self.call("preview",data=dict(session="t1",attachments=[original["path"]]),fail=True)
        self.assertIn("Unsafe preview asset directory",failure["error"])
        self.assertFalse(self.calls())

    def test_remote_and_failed_send(self):
        target = "fixture/t1"
        item, = self.call("attach","--session",target,str(self.src))["attachments"]
        data = dict(target=target,session=target,text="hello",attachments=[item])
        self.env["HC_FAIL"] = "put"
        self.call("send",data=data,fail=True)
        self.assertEqual([a[0] for a in self.calls()],["get","put"])
        self.env["HC_FAIL"] = "send"
        self.call("send",data=data,fail=True)
        self.assertEqual(self.calls()[-1], ["send","--json","--",target,"hello\n/remote/copied.png"])
        self.assertEqual(len([a for a in self.calls() if a[0]=="send"]),1)
        self.assertEqual(self.call("history","--session",target), {"history":[]})

    def test_clipboard_failure_and_timeout_preserve_existing_image(self):
        item, = self.call("attach","--session","t7",str(self.src))["attachments"]
        helper = self.home / "clipboard"
        helper.write_text("#!/usr/bin/env python3\nimport json,sys\n"
                          "print(json.dumps({'error':'Cannot read photo.png. Copy the image again.'}))\n"
                          "sys.exit(1)\n")
        helper.chmod(0o700)
        self.env["HERDR_CLIPBOARD"] = str(helper)
        self.assertEqual(self.call("paste","--session","t7",fail=True)["error"],
                         "Cannot read photo.png. Copy the image again.")
        helper.write_text("#!/usr/bin/env python3\nimport time\ntime.sleep(30)\n")
        self.assertIn("15 seconds", self.call("paste","--session","t7",fail=True)["error"])
        self.assertEqual(Path(item["path"]).read_bytes(), PNG)
        self.assertFalse(self.calls())

    def test_paste_adapter_only(self):
        helper = self.home / "clipboard"
        helper.write_text("""#!/usr/bin/env python3
import sys,json
from pathlib import Path
assert sys.argv[1] == '--destination'
p = Path(sys.argv[2])/'paste.png'
p.write_bytes(bytes.fromhex('89504e470d0a1a0a'))
print(json.dumps(dict(attachments=[dict(path=str(p),name=p.name)])))
""")
        helper.chmod(0o700)
        self.env["HERDR_CLIPBOARD"]=str(helper)
        result = self.call("paste","--session","t7")
        self.assertTrue(Path(result["attachments"][0]["path"]).exists())
        self.assertFalse(self.calls())


if __name__ == "__main__":
    unittest.main()
