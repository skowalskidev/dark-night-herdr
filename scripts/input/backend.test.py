#!/usr/bin/env python3
"""Exercise the composer's public adapter protocol in an isolated personal home."""
import json
import os
import stat
import subprocess
import sys
import tempfile
import time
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
import json, os, sys, struct, time
from pathlib import Path
args = sys.argv[1:]
def log(value):
    with open(os.environ['HC_LOG'], 'a') as f:
        print(json.dumps(value), file=f)
if args[0] != 'connect': log(args)
action = args[0]
if action == 'get':
    name = os.environ.get('HC_FOREGROUND', 'example')
    asked = sum(json.loads(line)[0] == 'get' for line in open(os.environ['HC_LOG']))
    print(json.dumps(dict(address=args[-1].split('/')[-1], state='live',
                          status=json.loads(os.environ['HC_STATUS_RAW']) if 'HC_STATUS_RAW' in os.environ else dict(app=os.environ.get('HC_APP','example'), state='blocked' if asked <= int(os.environ.get('HC_BLOCKED_GETS','0')) else os.environ.get('HC_STATUS','idle')),
                          foreground=dict(name=name, argv=json.loads(os.environ.get('HC_ARGV',json.dumps([name])))))))
elif action == 'put':
    time.sleep(float(os.environ.get('HC_PUT_TAKES','0')))
    print(json.dumps(dict(path='/remote/copied.png', bytes=Path(args[-1]).stat().st_size)))
elif action == 'send':
    print('{"turn":1}')
elif action == 'keys':
    taken = os.environ.get('HC_TAKEN_AFTER')
    if taken:
        presses = Path(os.environ['HC_LOG']).with_name('presses')
        count = int(presses.read_text()) + 1 if presses.exists() else 1
        presses.write_text(str(count))
    print('{"turn":1}')
elif action == 'read':
    presses = Path(os.environ['HC_LOG']).with_name('presses')
    taken = os.environ.get('HC_TAKEN_AFTER')
    done = taken and presses.exists() and int(presses.read_text()) >= int(taken)
    # With HC_ANSWER_AFTER the text shows only once it was pasted, unless HC_TYPED says a person typed it before.
    done = done or ('HC_ANSWER_AFTER' in os.environ and not os.environ.get('HC_TYPED')
                    and not presses.with_name('pasted').exists())
    print(json.dumps(dict(complete=True,how='screen',text='────\\n❯\\n────' if done else os.environ.get('HC_READ_TEXT','────\\n❯\\n────'))))
elif action == 'attach':
    sys.stdout.write(os.environ.get('HC_PAINT',''))
elif action == 'connect':
    def read(n):
        data = b''
        while len(data) < n:
            chunk = sys.stdin.buffer.read(n-len(data))
            if not chunk: sys.exit(0)
            data += chunk
        return data
    def reply(value):
        data = json.dumps(value).encode()
        sys.stdout.buffer.write(struct.pack('<IBI',0,0,len(data))+data)
        sys.stdout.buffer.flush()
    sys.stdin.buffer.readline()
    print('{"jsonrpc":"2.0","id":0,"result":{}}', flush=True)
    pending = None
    while True:
        channel,kind,size = struct.unpack('<IBI',read(9))
        message=json.loads(read(size))
        method=message['method']; params=message.get('params',{})
        if method == '$/cancelRequest':
            log(['cancel',str(params['id'])])
            time.sleep(float(os.environ.get('HC_CANCEL_DELAY','0')))
            if os.environ.get('HC_RACE'):
                reply(dict(id=pending,result=dict(turn=1)))
            else:
                reply(dict(id=pending,error=dict(message=os.environ.get('HC_CANCEL_MESSAGE','send cancelled before typing'),data=dict(kind='cancelled'))))
            continue
        if method == 'terminal.send':
            log(['send','--json','--',params['terminal'],params['text']])
            if 'HC_ANSWER_AFTER' in os.environ:  # like hc: answer when a turn starts, else after a few seconds
                here = Path(os.environ['HC_LOG'])
                here.with_name('pasted').touch()
                end = time.time() + float(os.environ['HC_ANSWER_AFTER'])
                while time.time() < end and not (os.environ.get('HC_TAKEN_AFTER') and here.with_name('presses').exists()
                        and int(here.with_name('presses').read_text()) >= int(os.environ['HC_TAKEN_AFTER'])):
                    time.sleep(.02)
                log(['answered'])
            if os.environ.get('HC_MALFORMED'):
                reply(json.loads(os.environ['HC_MALFORMED'])); continue
            if os.environ.get('HC_ASKS_LATE') and sum('"send"' in l for l in open(os.environ['HC_LOG'])) == 1:
                reply(dict(id=message['id'],error=dict(message='t1 is blocked (question)',data=dict(kind='blocked')))); continue
            if os.environ.get('HC_WAIT') and (pending is None or os.environ.get('HC_WAIT_ALL')):
                pending=message['id']; continue
        elif method == 'terminal.keys':
            log(['keys','--json','--',params['terminal'],*params['keys']])
        if os.environ.get('HC_FAIL') == 'send':
            reply(dict(id=message['id'],error=dict(message='failed',data=dict(kind='blocked'))))
        else: reply(dict(id=message['id'],result=dict(turn=1)))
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
                                                     delivery="fixture-history", attachments=[item])), {"sent":True})
        self.assertEqual(self.calls()[-1], ["send","--json","--","t1","-draft\nnext\n" + str(path)])
        entry, = self.call("history","--session","t1")["history"]
        self.assertEqual(entry["attachments"], [item])
        self.assertEqual(entry["text"], "-draft\nnext")
        self.assertEqual(entry["delivery"], "fixture-history")  # the field drops the draft it kept once this shows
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

    def test_a_message_waits_out_a_question_and_a_return_is_noted_without_its_text(self):
        payload = dict(target="t1", session="t1", text="secret words")
        self.env.update(HC_BLOCKED_GETS="2")
        self.assertTrue(self.call("send", data=payload)["sent"])
        self.assertEqual([c[0] for c in self.calls()], ["get", "get", "get", "send"])
        note = self.home / ".local/state/dark-night-herdr/input/returned.jsonl"
        self.assertFalse(note.exists())
        self.assertEqual(self.backend().WAIT_IN_LINE, 400)
        self.env.update(HC_BLOCKED_GETS="99", HERDR_WAIT_IN_LINE="1.2")
        self.call("send", data=payload, fail=True)
        self.assertEqual(sum(c[0] == "send" for c in self.calls()), 1)
        row = json.loads(note.read_text())
        self.assertEqual((row["terminal"], row["why"]), ("t1", "Select a live agent terminal ready for input."))
        self.assertGreater(row["seconds"], 1)
        self.assertNotIn("secret", note.read_text())
        self.assertEqual(note.stat().st_mode & 0o777, 0o600)

    def test_a_question_that_appears_while_sending_is_waited_out_too(self):
        self.env.update(HC_ASKS_LATE="1")
        self.assertTrue(self.call("send", data=dict(target="t1", session="t1", text="x"))["sent"])
        self.assertEqual([c[0] for c in self.calls()], ["get", "send", "get", "send"])

    def test_an_ended_agent_that_left_a_question_behind_is_no_reason_to_wait(self):
        self.env.update(HC_BLOCKED_GETS="99", HC_FOREGROUND="zsh")
        self.call("send", data=dict(target="t1", session="t1", text="x"), fail=True)
        self.assertEqual(len(self.calls()), 1)

    def test_a_reload_ends_the_waiting_send_so_its_text_can_be_sent_again_once(self):
        import time
        folder = self.home / ".local/state/dark-night-herdr/input/t1/delivery-fixture-recall"
        data = dict(session="t1", delivery="fixture-recall")
        for wait, killed in ((dict(HC_BLOCKED_GETS="99"), False), (dict(HC_WAIT="1"), False), (dict(HC_BLOCKED_GETS="99"), True)):
            self.log.unlink(missing_ok=True)
            proc = subprocess.Popen([sys.executable, str(ADAPTER), "send", "--home", str(self.home), "--input-json"],
                                    env=dict(self.env, **wait), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
            proc.stdin.write(json.dumps(dict(data, target="t1", text="once")))
            proc.stdin.close()
            until = time.monotonic() + 10
            while not ((folder / "phase").exists() and (killed or "HC_WAIT" not in wait or any(c[0] == "send" for c in self.calls()))):
                self.assertLess(time.monotonic(), until, "the send never waited")
                time.sleep(.01)
            if "HC_WAIT" not in wait and not killed:
                self.assertIn("question", self.call("release", data=data)["message"])
            if killed:
                proc.kill(); proc.wait()
            self.assertTrue(self.call("recall", data=data)["ended"])
            self.assertFalse(folder.exists())
            self.assertNotEqual(proc.wait(timeout=5), 0)
            proc.stdout.close()
            self.assertEqual(sum(c[0] == "send" for c in self.calls()), int("HC_WAIT" in wait))
            self.assertEqual(self.call("history", "--session", "t1")["history"], [])
        self.assertTrue(self.call("recall", data=data)["ended"])

    def test_a_reload_during_a_slow_upload_sends_nothing(self):
        import time
        data = dict(session="far/t1", delivery="fixture-upload")
        proc = subprocess.Popen([sys.executable, str(ADAPTER), "send", "--home", str(self.home), "--input-json"],
                                env=dict(self.env, HC_PUT_TAKES="1.5"), stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        attached = self.call("attach", "--session", "far/t1", str(self.src))["attachments"]
        proc.stdin.write(json.dumps(dict(data, target="far/t1", text="once", attachments=attached)))
        proc.stdin.close()
        until = time.monotonic() + 10
        while not any(c[0] == "put" for c in self.calls()):
            self.assertLess(time.monotonic(), until, "the upload never began")
            time.sleep(.01)
        self.assertTrue(self.call("recall", data=data)["ended"])
        self.assertNotEqual(proc.wait(timeout=5), 0)
        proc.stdout.close()
        self.assertFalse([c for c in self.calls() if c[0] == "send"])

    def test_an_agent_that_reported_no_state_gets_the_message_and_another_program_does_not(self):
        payload = dict(target="t1", session="t1", text="hello")
        for program, sent in (("claude", 1), ("codex", 1), ("zsh", 0), ("vim", 0), ("Python", 0)):
            self.log.unlink(missing_ok=True)
            self.env.update(HC_STATUS_RAW="null", HC_FOREGROUND=program)
            self.call("send", data=payload, fail=not sent)
            self.assertEqual(sum(c[0] == "send" for c in self.calls()), sent, program)

    def test_a_chat_resumed_through_a_launcher_gets_the_message_without_ever_reporting_a_state(self):
        """After a restart of the computer Herdr resumes a chat by its command, often a launcher script; its Claude may never report."""
        payload = dict(target="t1", session="t1", text="hello")
        python = "/opt/python/Python"
        for name, argv, sent in (
                ("Python", [python, "/home/me/claude-launch.py", "--resume", "fixture"], 1),
                ("node", ["node", "/lib/codex/bin/codex.js", "resume"], 1),
                ("2.1.335", ["/home/me/.local/share/claude/versions/2.1.335", "--resume", "fixture"], 1),
                ("Python", [python, "/home/me/report.py", "claude"], 0),
                ("Python", [python, "-m", "claude"], 0),
                ("vim", ["vim", "claude.md"], 0),
                ("tail", ["tail", "claude.log"], 0),
                ("zsh", ["zsh", "/home/me/claude-launch.sh"], 0)):
            self.log.unlink(missing_ok=True)
            self.env.update(HC_STATUS_RAW="null", HC_FOREGROUND=name, HC_ARGV=json.dumps(argv))
            self.call("send", data=payload, fail=not sent)
            self.assertEqual(sum(c[0] == "send" for c in self.calls()), sent, argv)

    def test_an_agent_whose_last_turn_failed_gets_the_message(self):
        """At a full usage limit the agent reports an error and waits at its prompt: the "go on" after the reset came back ten times."""
        payload = dict(target="t1", session="t1", text="go on")
        for program, sent in (("claude", 1), ("zsh", 0)):
            self.log.unlink(missing_ok=True)
            self.env.update(HC_STATUS_RAW=json.dumps(dict(app="claude-code", state="error")), HC_FOREGROUND=program)
            self.call("send", data=payload, fail=not sent)
            self.assertEqual(sum(c[0] == "send" for c in self.calls()), sent, program)

    def test_version_named_agent_and_shell_guard(self):
        launcher = str(self.home / ".local/share/claude/versions/2.1.335")
        self.env.update(HC_FOREGROUND="2.1.335", HC_APP="claude-code", HC_ARGV=json.dumps([launcher]))
        payload = dict(target="t1", session="t1", text="draft")
        self.assertTrue(self.call("send", data=payload)["sent"])
        self.env.update(HC_FOREGROUND="zsh", HC_ARGV=json.dumps(["zsh", launcher]))
        self.call("send", data=payload, fail=True)
        # A Claude send also reads the input box, any number of times; an empty box presses nothing.
        self.assertEqual([c[0] for c in self.calls() if c[0]!="read"], ["get","send","get"])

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

    def test_release_only_signals_its_live_delivery(self):
        data = dict(session="t1", delivery="fixture-delivery")
        self.assertFalse(self.call("release", data=data)["released"])
        self.assertFalse(self.calls())
        self.assertEqual(self.call("history", "--session", "t1")["history"], [])

    def test_cancel_before_typing_and_ack_race_never_replay_a_confirmed_send(self):
        import time
        for race in (False, True):
            delivery = "fixture-race" if race else "fixture-cancel"
            env = dict(self.env, HC_WAIT="1", HC_APP="claude-code", HC_FOREGROUND="claude",
                       **({"HC_RACE":"1"} if race else {}))
            proc = subprocess.Popen([sys.executable,str(ADAPTER),"send","--home",str(self.home),"--input-json"],
                                    env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            proc.stdin.write(json.dumps(dict(session="t1",target="t1",text="once",delivery=delivery)))
            proc.stdin.close()
            start = len(self.calls())
            deadline = time.monotonic() + 5
            while not any(c[0] == "send" for c in self.calls()[start:]):
                if time.monotonic() > deadline:
                    proc.kill(); self.fail("send never started")
                time.sleep(.01)
            self.assertTrue(self.call("release",data=dict(session="t1",delivery=delivery))["released"])
            proc.wait(timeout=5)
            output, errors = proc.stdout.read(), proc.stderr.read()
            proc.stdout.close(); proc.stderr.close()
            self.assertEqual(proc.returncode,0,(output,errors))
            calls=self.calls()[start:]
            self.assertEqual(sum(c[0]=="send" for c in calls),1 if race else 2)
            self.assertEqual(sum(c[0]=="keys" for c in calls),0 if race else 1)
            self.assertFalse(self.call("release",data=dict(session="t1",delivery=delivery))["released"])
            self.assertFalse((self.home/".local/state/dark-night-herdr/input/t1"/("delivery-"+delivery)).exists())

    def protocol(self, *, text="────\n❯\n────", status="idle", timeout=1, malformed="normal", cancel_message="send cancelled before typing", race=False, wait_all=False):
        import importlib.util
        import inspect
        import time
        from unittest.mock import patch
        spec = importlib.util.spec_from_file_location("review_backend", ADAPTER)
        backend = importlib.util.module_from_spec(spec); spec.loader.exec_module(backend)
        folder = self.home / "delivery"; folder.mkdir(exist_ok=True)
        env = dict(self.env, HC_WAIT="1", HC_APP="claude-code", HC_FOREGROUND="claude",
                   HC_READ_TEXT=text, HC_CANCEL_MESSAGE=cancel_message, HC_STATUS=status)
        if race: env["HC_RACE"]="1"
        if wait_all: env["HC_WAIT_ALL"]="1"
        env["HC_CANCEL_DELAY"]=".05"
        if malformed != "normal": env["HC_MALFORMED"] = json.dumps(malformed)
        with patch.dict(os.environ, env, clear=True):
            if "timeout" in inspect.signature(backend.send_message).parameters:
                # The time to send counts from the send itself: on a busy computer the stand-in alone takes
                # longer than a short timeout to start. The other limits only end a run that hangs.
                clock, start, sent = time.monotonic, time.monotonic(), []
                def since_send():
                    if not sent and any(c[0] == "send" for c in self.calls()): sent.append(clock())
                    return start + (clock() - sent[0] if sent else min(clock() - start, timeout / 2))
                with patch.object(backend.time, "monotonic", side_effect=since_send):
                    return backend.send_message(str(self.hc), "t1", "once", folder,
                                                timeout=timeout, cancel_timeout=5, force_timeout=1)
            # Reproduce the old literal 90 s deadline without making the red run wait.
            if timeout < 1:
                clock=time.monotonic; start=clock()
                with patch.object(backend.time,"monotonic",side_effect=lambda:(clock()-start)*1000):
                    return backend.send_message(str(self.hc), "t1", "once", folder)
            return backend.send_message(str(self.hc), "t1", "once", folder)

    def test_force_stashes_whole_input_without_arrows_and_refuses_remaining_text(self):
        (self.home / "delivery").mkdir(); (self.home / "delivery/force").touch()
        with self.assertRaisesRegex(ValueError,"unconfirmed"):
            self.protocol(text="────\n❯ first line\n  remaining suffix\n────", cancel_message="send cancelled before typing")
        calls=self.calls()
        self.assertEqual(sum(c[0]=="send" for c in calls),1)
        keys=next(c[4:] for c in calls if c[0]=="keys")
        # Down from the last row selects Claude's background-task footer; Ctrl+S stashes any length.
        self.assertEqual(keys,["ctrl+s","ctrl+u"])
        self.assertFalse({"ctrl+c","esc","down","up"} & set(keys))
        self.assertTrue(any(c[0]=="read" for c in calls))

    def test_force_sends_now_while_claude_works_but_never_into_a_dialog(self):
        (self.home / "delivery").mkdir(); (self.home / "delivery/force").touch()
        for status in ("working", "error"):
            self.log.unlink(missing_ok=True); (self.home / "delivery/force").touch()
            self.protocol(status=status)
            self.assertEqual(sum(c[0]=="send" for c in self.calls()),2,status)
        start=len(self.calls())
        with self.assertRaises(ValueError):
            self.protocol(status="blocked")
        self.assertFalse(any(c[0]=="keys" for c in self.calls()[start:]))

    def backend(self):
        import importlib.util
        spec=importlib.util.spec_from_file_location("held_backend",ADAPTER)
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        return module

    def test_held_draft_matches_only_this_unsent_submission(self):
        held=self.backend().held_draft
        screen=lambda box,below="": dict(complete=True,how="screen",text="out\n────\n"+box+"\n────\n"+below)
        draft="Look, after my branches are merged, they stay. "
        self.assertTrue(held(screen("❯\u00a0[Image #171]Look, after my branches are\n  merged, they stay."),draft))
        self.assertIsNone(held(screen("❯ [Image #3]Look, after my branches are merged, they stay.","  Pasting…"),draft))
        self.assertTrue(held(screen("❯ [Pasted text #2 +40 lines][Image #4]"),"long\n"*40))
        for box in ("❯\u00a0","❯ Press up to edit queued messages","❯ humanLook, after my branches are merged, they stay.",
                    "❯ [Image #3]"):
            with self.subTest(box=box): self.assertFalse(held(screen(box),draft))
        self.assertFalse(held(dict(complete=True,how="screen",text="no input box"),draft))

    def test_held_draft_counts_attachment_paths_claude_kept_as_text(self):
        # 16 Dec: the box held the message plus its screenshot path as plain text, so the draft-only
        # comparison said "taken" and the swallowed Enter was never pressed again.
        held=self.backend().held_draft
        screen=lambda box: dict(complete=True,how="screen",text="out\n────\n"+box+"\n────\n")
        draft="I don't see a way to add the Google Chrome for testing to this."
        path="/Users/me/.local/state/dark-night-herdr/input/t1/tmp4yyx8cuw/tmp316_bmdi/Screenshot 2026-12-16 at 19.20.16.png"
        box="❯ I don't see a way to add the Google Chrome for testing to this.\n  /Users/me/.local/state/dark-night-herdr/input/t1/tmp4yyx8cuw/tmp316_bmdi/Screenshot 2026-12-16 at\n  19.20.16.png"
        self.assertTrue(held(screen(box),draft,[path]))
        self.assertTrue(held(screen("❯ [Image #2]"+draft),draft,[path]),"a path Claude turned into an image chip")
        self.assertTrue(held(screen("❯ "+path),"",[path]),"attachment alone")
        self.assertFalse(held(screen("❯ "+draft+" /other/file.png"),draft,[path]))
        self.assertFalse(held(screen("❯ "+draft),draft+" more",[path]))

    def test_claude_send_repeats_enter_only_while_its_own_text_is_held(self):
        self.env.update(HC_APP="claude-code",HC_FOREGROUND="claude")
        # Image attach, hooks or compaction swallowed the first Enter, then the second.
        for box,taken,expected in (("❯ [Image #9]see this","2",2),("❯ ","1",0),("❯ someone else's draft","1",0)):
            (self.home/"presses").unlink(missing_ok=True)
            start=len(self.calls())
            self.env.update(HC_READ_TEXT="────\n"+box+"\n────",HC_TAKEN_AFTER=taken)
            with self.subTest(box=box):
                result=self.call("send",data=dict(target="t1",session="t1",text="see this"))
                self.assertEqual(result,{"sent":True})
                keys=[c for c in self.calls()[start:] if c[0]=="keys"]
                self.assertEqual([c[-1] for c in keys],["enter"]*expected)
        self.env.update(HC_APP="codex",HC_FOREGROUND="codex",HC_READ_TEXT="────\n❯ see this\n────")
        start=len(self.calls())
        self.call("send",data=dict(target="t1",session="t1",text="see this"))
        self.assertFalse(any(c[0] in {"keys","read"} for c in self.calls()[start:]))

    def test_claude_send_with_a_path_kept_as_text_presses_enter_again(self):
        self.env.update(HC_APP="claude-code",HC_FOREGROUND="claude")
        item, = self.call("attach", data=dict(session="t1", attachments=[str(self.src)]))["attachments"]
        self.env.update(HC_READ_TEXT="────\n❯ see this\n  "+item["path"]+"\n────",HC_TAKEN_AFTER="1")
        start=len(self.calls())
        self.assertEqual(self.call("send",data=dict(target="t1",session="t1",text="see this",attachments=[item])),{"sent":True})
        self.assertEqual([c[-1] for c in self.calls()[start:] if c[0]=="keys"],["enter"])

    def test_a_dropped_enter_is_pressed_again_before_hc_answers(self):
        # hc answers a send only when a turn starts, or after 5 s: until then the text sat in the box.
        self.env.update(HC_APP="claude-code",HC_FOREGROUND="claude",HC_ANSWER_AFTER="5",HC_TAKEN_AFTER="1",
                        HC_READ_TEXT="────\n❯ see this\n────")
        began=time.monotonic()
        self.assertEqual(self.call("send",data=dict(target="t1",session="t1",text="see this")),{"sent":True})
        self.assertLess(time.monotonic()-began,3.5,"the box was watched only after hc answered")
        seen=[c[0] for c in self.calls() if c[0] in {"send","keys","answered"}]
        self.assertEqual(seen,["send","keys","answered"],"one Enter, before hc's answer, and one send")

    def test_text_already_in_the_box_gets_no_enter_before_hc_answers(self):
        self.env.update(HC_APP="claude-code",HC_FOREGROUND="claude",HC_ANSWER_AFTER="2.5",HC_TYPED="1",HC_TAKEN_AFTER="1",
                        HC_READ_TEXT="────\n❯ see this\n────")
        self.call("send",data=dict(target="t1",session="t1",text="see this"))
        seen=[c[0] for c in self.calls() if c[0] in {"send","keys","answered"}]
        self.assertEqual(seen,["send","answered","keys"])

    def test_a_failed_send_ends_the_watch(self):
        self.env.update(HC_APP="claude-code",HC_FOREGROUND="claude",HC_ANSWER_AFTER=".3",HC_FAIL="send",
                        HC_READ_TEXT="────\n❯ see this\n────")
        began=time.monotonic()
        self.call("send",data=dict(target="t1",session="t1",text="see this"),fail=True)
        self.assertLess(time.monotonic()-began,3)
        self.assertFalse(any(c[0]=="keys" for c in self.calls()))

    def test_held_enter_is_bounded_and_reports_text_still_held(self):
        from unittest.mock import patch
        backend=self.backend()
        with patch.dict(os.environ,dict(self.env,HC_READ_TEXT="────\n❯ [Image #9]see this\n────")):
            self.assertFalse(backend.press_held_enter(str(self.hc),"t1","see this",settle=.05,limit=6,presses=3))
        self.assertEqual(sum(c[0]=="keys" for c in self.calls()),3)
        with patch.dict(os.environ,dict(self.env,HC_READ_TEXT="────\n❯ [Image #9]see this\n────\n  Pasting…")):
            self.assertFalse(backend.press_held_enter(str(self.hc),"t1","see this",settle=.05,limit=.5))
        self.assertEqual(sum(c[0]=="keys" for c in self.calls()),3)
        import threading
        answered,stop=threading.Event(),threading.Event()
        threading.Timer(1.5,stop.set).start()
        with patch.dict(os.environ,dict(self.env,HC_READ_TEXT="────\n❯ [Image #9]see this\n────")):
            backend.press_held_enter(str(self.hc),"t1","see this",settle=.05,presses=2,answered=answered,stop=stop,clear=True)
        self.assertEqual(sum(c[0]=="keys" for c in self.calls()),5,"the same bound holds while hc has not answered")

    def test_timeout_requests_cancel_and_waits_for_acknowledgement(self):
        with self.assertRaisesRegex(ValueError,"cancelled before typing"):
            self.protocol(timeout=.2)
        self.assertTrue(any(c[0]=="cancel" for c in self.calls()))
        self.assertEqual(sum(c[0]=="send" for c in self.calls()),1)

    def test_success_at_deadline_wins_without_clearing_or_replaying(self):
        self.protocol(timeout=.2,race=True)
        self.assertTrue(any(c[0]=="cancel" for c in self.calls()))
        self.assertEqual(sum(c[0]=="send" for c in self.calls()),1)
        self.assertFalse(any(c[0]=="keys" for c in self.calls()))

    def test_replacement_draft_hold_is_bounded_and_cancelled(self):
        (self.home / "delivery").mkdir(); (self.home / "delivery/force").touch()
        with self.assertRaisesRegex(ValueError,"cancelled before typing"):
            self.protocol(wait_all=True)
        self.assertEqual([c for c in self.calls() if c[0]=="cancel"],[["cancel","1"],["cancel","3"]])
        self.assertEqual(sum(c[0]=="send" for c in self.calls()),2)

    def test_repeated_release_reports_current_phase(self):
        self.call("history","--session","t1")
        folder=self.home/".local/state/dark-night-herdr/input/t1/delivery-fixture-delivery"
        folder.mkdir(mode=0o700)
        first=self.call("release",data=dict(session="t1",delivery="fixture-delivery"))
        self.assertTrue(first["released"]); self.assertIn("Waiting",first["message"])
        (folder/"phase").write_text("Send now is waiting for terminal confirmation (up to 8 seconds).")
        second=self.call("release",data=dict(session="t1",delivery="fixture-delivery"))
        self.assertIn("8 seconds",second["message"])
        self.assertFalse(self.calls())

    def test_empty_prompt_requires_a_complete_single_input_or_styled_ghost(self):
        import importlib.util
        from unittest.mock import patch
        spec=importlib.util.spec_from_file_location("prompt_backend",ADAPTER)
        backend=importlib.util.module_from_spec(spec);spec.loader.exec_module(backend)
        ghost='Try "a task"'
        esc=chr(27)
        for paint,expected in [("❯ "+ghost,False),("❯ "+esc+"[0m"+esc+"[2m"+ghost+esc+"[0m",True)]:
            paint="────\n"+paint+"\n────"
            with self.subTest(expected=expected),patch.dict(os.environ,dict(self.env,HC_READ_TEXT="────\n❯ "+ghost+"\n────",HC_PAINT=paint)):
                self.assertEqual(backend.empty_prompt(str(self.hc),"t1"),expected)
        for bad in [None,[],dict(complete=False,how="screen",text="────\n❯\n────")]:
            with self.assertRaisesRegex(ValueError,"unconfirmed"): backend.prompt_body(bad)
        self.assertIsNone(backend.prompt_body(dict(complete=True,how="screen",text="────\n❯ original\n  ────\n  ❯\n────")))

    def test_definite_before_typing_cancellation_allows_recovery(self):
        (self.home / "delivery").mkdir(); (self.home / "delivery/force").touch()
        self.protocol()
        self.assertEqual(sum(c[0]=="send" for c in self.calls()),2)
        self.assertTrue(any(c[0]=="read" for c in self.calls()))

    def test_force_ambiguous_cancel_never_clears_or_replays(self):
        (self.home/"delivery").mkdir();(self.home/"delivery/force").touch()
        for message in ("cancelled","it may still have been typed; check with hc read before retrying"):
            start=len(self.calls())
            with self.subTest(message=message),self.assertRaisesRegex(ValueError,"unconfirmed"):
                self.protocol(cancel_message=message)
            calls=self.calls()[start:]
            self.assertEqual(sum(c[0]=="send" for c in calls),1)
            self.assertFalse(any(c[0] in {"keys","read"} for c in calls))

    def test_timeout_ambiguous_cancel_does_not_claim_before_typing(self):
        with self.assertRaisesRegex(ValueError,"unconfirmed") as error:
            self.protocol(timeout=.2,cancel_message="it may still have been typed; check with hc read before retrying")
        self.assertNotIn("Draft preserved",str(error.exception))
        self.assertEqual(sum(c[0]=="send" for c in self.calls()),1)
        self.assertFalse(any(c[0]=="keys" for c in self.calls()))

    def test_truthy_non_object_target_status_is_clean_unconfirmed(self):
        for status in (["idle"],"idle",True,1):
            self.env["HC_STATUS_RAW"]=json.dumps(status)
            with self.subTest(status=status):
                result=self.call("send",data=dict(session="t1",target="t1",text="once"),fail=True)
                self.assertIn("unconfirmed",result["error"])
        self.assertFalse(any(c[0]=="send" for c in self.calls()))

    def test_malformed_protocol_values_are_clean_unconfirmed_errors(self):
        (self.home / "delivery").mkdir(); (self.home / "delivery/force").touch()
        for value in (None, [], {"id":1,"error":{"data":None}}, {"id":1,"error":[]}, {"id":1,"result":None}):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError,"unconfirmed"):
                self.protocol(malformed=value)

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
            self.assertEqual(asset.parent, Path("data/dark-night-previews/t1"))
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

    def test_any_file_attaches_as_a_chip_without_parsing_it(self):
        import time, zipfile
        archive = self.home / "bundle.zip"
        with zipfile.ZipFile(archive, "w") as z:
            for n in range(2000):
                z.writestr(f"dir{n % 50}/file{n}.txt", "x" * 1000)
        text = self.home / "notes.md"
        text.write_text("# Title\n\tindented\x1b[31m\u202e\n" + "é" * 3000 + "\n" + "line\n" * 5000)
        binary = self.home / "blob.bin"
        binary.write_bytes(bytes(range(256)) * 64)
        pdf = self.home / "doc.pdf"
        pdf.write_bytes(b"%PDF-1.7\n" + b"0" * 100)
        big = self.home / "huge.log"
        with big.open("wb") as f:
            f.truncate(500 * 1024 * 1024)
            f.seek(0); f.write(b"start of a huge log\n")
        started = time.monotonic()
        items = self.call("attach", data=dict(session="t1", attachments=[str(p) for p in (archive, text, binary, pdf, big, self.src)]))["attachments"]
        self.assertLess(time.monotonic() - started, 20)
        self.assertEqual([i["kind"] for i in items], ["archive", "text", "file", "pdf", "file", "image"])
        self.assertEqual([i["name"] for i in items], ["bundle.zip", "notes.md", "blob.bin", "doc.pdf", "huge.log", "pasted image.png"])
        self.assertEqual(items[4]["size"], 500 * 1024 * 1024)
        self.assertEqual(items[0]["size"], archive.stat().st_size)
        for item in items:
            self.assertEqual(stat.S_IMODE(Path(item["path"]).stat().st_mode), 0o600)
        helper = self.home / "thumb-helper"
        helper.write_text("#!/usr/bin/env python3\nimport sys\nsys.exit('a non-image must never reach the image helper')\n")
        helper.chmod(0o700)
        self.env["HERDR_CLIPBOARD"] = str(helper)
        self.env["HERDR_APP_HOME"] = str(self.home / "profile")
        started = time.monotonic()
        previews = self.call("preview", data=dict(session="t1", attachments=[i["path"] for i in items[:5]]))["attachments"]
        self.assertLess(time.monotonic() - started, 5)
        zipped, notes, blob, document, huge = previews
        self.assertNotIn("text", zipped)
        self.assertNotIn("text", blob)
        self.assertNotIn("text", document)
        self.assertTrue(notes["truncated"])
        self.assertTrue(notes["text"].startswith("# Title\n    indented[31m\n"))
        self.assertLessEqual(len(notes["text"].encode()), 4096)
        self.assertLessEqual(max(len(line) for line in notes["text"].split("\n")), 200)
        self.assertNotIn("\x1b", notes["text"])
        self.assertEqual(huge["kind"], "file", "NUL bytes after the header make it binary")
        self.assertFalse(self.calls())

    def test_text_preview_reads_only_the_first_4kb(self):
        big = self.home / "big.txt"
        with big.open("w") as f:
            for n in range(200000):
                f.write(f"row {n}\n")
        item, = self.call("attach", data=dict(session="t1", attachments=[str(big)]))["attachments"]
        self.assertEqual(item["kind"], "text")
        self.env["HERDR_CLIPBOARD"] = "/usr/bin/true"
        self.env["HERDR_APP_HOME"] = str(self.home / "profile")
        preview, = self.call("preview", data=dict(session="t1", attachments=[item["path"]]))["attachments"]
        self.assertEqual(preview["text"].split("\n")[:2], ["row 0", "row 1"])
        self.assertEqual(len(preview["text"].split("\n")), 12)
        self.assertTrue(preview["truncated"])

    def test_folders_and_links_are_refused_with_a_readable_reason(self):
        folder = self.home / "folder"
        folder.mkdir()
        link = self.home / "link.png"
        link.symlink_to(self.src)
        for path in (folder, link, self.home / "missing.zip"):
            failure = self.call("attach", data=dict(session="t1", attachments=[str(path)]), fail=True)
            self.assertEqual(failure["error"], "Choose a file, not a folder or link.")

    def test_pasted_files_copy_like_a_drop(self):
        archive = self.home / "copied in finder.zip"
        archive.write_bytes(b"PK\x03\x04" + b"\0" * 64)
        helper = self.home / "clipboard"
        helper.write_text("#!/usr/bin/env python3\nimport json\nprint(json.dumps(dict(files=[%r])))\n" % str(archive))
        helper.chmod(0o700)
        self.env["HERDR_CLIPBOARD"] = str(helper)
        item, = self.call("paste", "--session", "t7")["attachments"]
        self.assertEqual((item["name"], item["kind"], item["size"]), ("copied in finder.zip", "archive", 68))
        self.assertNotEqual(item["path"], str(archive))
        self.assertTrue(archive.exists())


if __name__ == "__main__":
    unittest.main()
