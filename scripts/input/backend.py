#!/usr/bin/env python3
"""Local data adapter for the Herdr composer. Only explicit submit starts terminal.send."""
import argparse
import fcntl
import json
import os
import re
import selectors
import shutil
import stat
import struct
import subprocess
import sys
import tempfile
import threading
import time
import unicodedata
import uuid
from pathlib import Path

ADDRESS = re.compile(r"(?:[A-Za-z0-9][\w.-]*/)?t[0-9a-z]+", re.ASCII)
NAME = re.compile(r"[\w.-]+", re.ASCII)
SKIP = {"node_modules", "__pycache__", "target", "vendor"}
MANIFESTS = (".claude-plugin/plugin.json", ".codex-plugin/plugin.json")


def safe_text(value, multiline=False):
    if not isinstance(value, str):
        raise ValueError("Unsupported control character or text value.")
    if multiline:
        value = value.replace("\r\n", "\n").replace("\r", "\n")
    if any(unicodedata.category(c) in {"Cc", "Cs"} and not (multiline and c in "\t\n") for c in value):
        raise ValueError("Unsupported control character or text value.")
    return value


def skill_metadata(path):
    with path.open(encoding="utf-8", errors="replace") as f:
        if f.readline(1024).strip() != "---":
            return {}
        lines = []
        size = 0
        while size < 65536:
            line = f.readline(65536 - size)
            if not line or line.strip() == "---":
                break
            lines.append(line.rstrip())
            size += len(line)
    fields = {}
    active = None
    for line in lines:
        if line.startswith((" ", "\t")) and active:
            fields[active] += " " + line.strip()
        elif line.strip():
            key, _, value = line.partition(":")
            active = key if key in {"name", "description"} else None
            if active:
                value = value.strip()
                fields[active] = "" if re.fullmatch(r"[>|][+-]?", value) else value
    return {k: v.strip().strip("'\042") for k, v in fields.items()}


def discover(home):
    sources = [(home / path, personal) for path, personal in (
        (".agents/skills", True), (".claude/skills", True),
        (".claude/plugins/cache", False), (".claude/plugins/marketplaces", False),
        (".claude/plugins/synced", False), (".codex/plugins/cache", False))]
    # Claude records installs outside its cache too. Project and local scopes belong to
    # another workspace and should never appear in a personal composer.
    index = home / ".claude/plugins/installed_plugins.json"
    if index.is_file():
        try:
            records = json.loads(index.read_text())["plugins"]
            for installs in records.values():
                for install in installs:
                    if install.get("scope") == "user" and install.get("installPath"):
                        sources.append((Path(install["installPath"]), False))
        except (OSError, KeyError, TypeError, ValueError, AttributeError):
            pass
    trusted_roots = tuple(root.resolve() for root, _ in sources if root.is_dir())
    # Recursive watches on the install roots also cover later additions. Watch
    # symlink destinations separately because filesystem watchers differ there.
    watch = set()
    missing = set()
    def watch_root(path):
        candidate = path.resolve()
        while not candidate.is_dir() and candidate != candidate.parent:
            candidate = candidate.parent
        if candidate not in {home, *home.parents}:
            watch.add(candidate)
        else:
            missing.add(str(path))
    for root, _ in sources:
        watch_root(root)
        if root.is_symlink():
            watch_root(root.parent)
    watch_root(index.parent)
    visited, catalog = set(), {}
    for root, personal in sources:
        stack = [(root, "", personal, frozenset())]
        while stack:
            directory, namespace, eligible, ancestors = stack.pop()
            try:
                real = directory.resolve()
                if (not real.is_dir() or real == home or real in home.parents or real in ancestors
                        or real in {home / ".agents", home / ".claude", home / ".codex"}):
                    continue
                if directory.is_symlink() and not any(real.is_relative_to(r) for r in trusted_roots):
                    # Follow an explicitly linked install, without traversing unrelated
                    # home/system directories reached through a repository symlink.
                    if not any((real / marker).is_file() for marker in ("SKILL.md", *MANIFESTS)):
                        continue
                if directory.is_symlink():
                    watch_root(real)
                declared = []
                for manifest in MANIFESTS:
                    file = real / manifest
                    if file.is_file():
                        if file.is_symlink():
                            watch_root(file.resolve().parent)
                        data = json.loads(file.read_text())
                        plugin = data.get("name")
                        if isinstance(plugin, str) and NAME.fullmatch(plugin):
                            namespace = plugin
                            eligible = True
                            paths = data.get("skills", [])
                            if isinstance(paths, str):
                                paths = [paths]
                            if isinstance(paths, list):
                                declared = [real / p for p in paths if isinstance(p, str)
                                            and not Path(p).is_absolute() and ".." not in Path(p).parts]
                            break
                key = (real, namespace, eligible)
                if key in visited:
                    continue
                visited.add(key)
                skill = real / "SKILL.md"
                if eligible and skill.is_file():
                    info = skill_metadata(skill)
                    name = info.get("name") or real.name
                    if NAME.fullmatch(name):
                        qualified = f"{namespace}:{name}" if namespace else name
                        resolved = skill.resolve()
                        if skill.is_symlink():
                            watch_root(resolved.parent)
                        prev = catalog.get(resolved)
                        if prev is None or (namespace and ":" not in prev["name"]):
                            catalog[resolved] = dict(name=qualified, path=str(resolved),
                                                     description="".join(
                                                         c for c in info.get("description", "")
                                                         if not unicodedata.category(c).startswith("C")))
                descendants = ancestors | {real}
                stack.extend((child, namespace, eligible, descendants) for child in declared)
                children = sorted(real.iterdir(), reverse=True)
                stack.extend((child, namespace, eligible, descendants) for child in children
                             if not child.name.startswith(".") and child.name not in SKIP and child.is_dir())
            except (OSError, RuntimeError, ValueError, AttributeError):
                continue
    distinct = {}
    for entry in catalog.values():
        distinct.setdefault(entry["name"], entry)
    roots = sorted(path for path in watch if not any(parent in watch for parent in path.parents))
    return {"skills": sorted(distinct.values(), key=lambda entry: entry["name"].casefold()),
            "watchPaths": [str(path) for path in roots], "missingWatchPaths": sorted(missing)}


def private_dir(path):
    path.mkdir(mode=0o700, exist_ok=True)
    info = path.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
        raise ValueError("Unsafe session directory.")
    path.chmod(0o700)
    return path


def input_state(home=None, *, create=True):
    """Create the private input directory. An explicit home isolates fixture runs."""
    xdg = os.environ.get("XDG_STATE_HOME") if home is None else None
    state = Path(xdg) if xdg and Path(xdg).is_absolute() else (home or Path.home()) / ".local/state"
    if not create:
        return state / "dark-night-herdr/input"
    state.mkdir(mode=0o700, parents=True, exist_ok=True)
    return private_dir(private_dir(state / "dark-night-herdr") / "input")


def session_dir(home, session):
    if not isinstance(session, str) or not ADDRESS.fullmatch(session):
        raise ValueError("Select an explicit terminal address.")
    base = input_state(home)
    # Encode the separator to keep local and remote attachment trees disjoint.
    return private_dir(base / session.replace("/", "%2F"))


# Drawn as text in the preview: keep tabs and newlines, drop every other control character.
CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]")
IMAGE_MAGIC = (b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF87a", b"GIF89a", b"II*\0", b"MM\0*", b"BM")
HEIF_BRANDS = {b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1", b"avif", b"avis"}
ARCHIVE_MAGIC = (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08", b"\x1f\x8b", b"7z\xbc\xaf\x27\x1c",
                 b"Rar!\x1a\x07", b"BZh", b"\xfd7zXZ\x00", b"(\xb5/\xfd")
# A text preview reads at most this many bytes from the start of the file; nothing
# else in an attachment is ever read, decoded or walked (archives stay opaque).
TEXT_PREVIEW_BYTES = 4096
TEXT_PREVIEW_LINES = 12
TEXT_PREVIEW_COLUMNS = 200


def regular_file(path):
    if path.is_symlink() or not path.is_file():
        raise ValueError("Choose a file, not a folder or link.")


def file_kind(path):
    """Classify by the first bytes only: image, pdf, archive, text or file."""
    with path.open("rb") as f:
        head = f.read(TEXT_PREVIEW_BYTES)
    if head.startswith(IMAGE_MAGIC) or head[:4] == b"RIFF" and head[8:12] == b"WEBP" or \
            head[4:8] == b"ftyp" and head[8:12] in HEIF_BRANDS:
        return "image"
    if head.startswith(b"%PDF-"):
        return "pdf"
    if head.startswith(ARCHIVE_MAGIC) or head[257:262] == b"ustar":
        return "archive"
    if b"\0" in head:
        return "file"
    try:
        head.decode("utf-8")
    except UnicodeDecodeError as error:
        # A multi-byte character cut by the read limit is still text.
        if error.start < len(head) - 3:
            return "file"
    return "text"


def text_preview(path):
    """At most TEXT_PREVIEW_BYTES from the start, decoded leniently, line and column capped."""
    with path.open("rb") as f:
        head = f.read(TEXT_PREVIEW_BYTES)
    lines = head.decode("utf-8", "replace").replace("\r\n", "\n").split("\n")
    shown = [CONTROL.sub("", line.replace("\t", "    "))[:TEXT_PREVIEW_COLUMNS] for line in lines[:TEXT_PREVIEW_LINES]]
    truncated = path.stat().st_size > len(head) or len(lines) > TEXT_PREVIEW_LINES or \
        any(len(line) > TEXT_PREVIEW_COLUMNS for line in lines)
    return {"text": "\n".join(shown).rstrip(), "truncated": truncated}


def owned(base, value):
    raw = value["path"] if isinstance(value, dict) else value
    path = Path(safe_text(raw))
    if not path.is_absolute() or not path.resolve().is_relative_to(base.resolve()) or path.is_symlink():
        raise ValueError("Attachment belongs to another session.")
    regular_file(path)
    info = path.stat()
    if info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Attachment must be private.")
    name = safe_text(value.get("name", path.name) if isinstance(value, dict) else path.name)
    if not name or name != Path(name).name:
        raise ValueError("Invalid attachment name.")
    return {"name": name, "path": str(path.resolve()), "kind": file_kind(path), "size": info.st_size}


def copy_file(source, dest):
    """APFS clone first (instant, no extra space for a 500 MB file), else a streamed copy."""
    if sys.platform == "darwin" and subprocess.run(["/bin/cp", "-c", "--", str(source), str(dest)],
                                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
        return
    dest.unlink(missing_ok=True)
    with source.open("rb") as src, dest.open("xb") as out:
        shutil.copyfileobj(src, out, 1024 * 1024)


def attach(base, values):
    folder = Path(tempfile.mkdtemp(dir=base))
    result = []
    try:
        for value in values:
            source = Path(safe_text(value))
            regular_file(source)
            dest = Path(tempfile.mkdtemp(dir=folder)) / source.name
            copy_file(source, dest)
            dest.chmod(0o600)
            result.append(owned(base, str(dest)))
        return {"attachments": result}
    except Exception:
        shutil.rmtree(folder)
        raise


def preview(base, values, helper, home):
    images = [owned(base, value) for value in values]
    app_home = Path(os.environ.get("HERDR_APP_HOME") or (home or Path.home()) / ".config/herdr-app")
    if not app_home.is_absolute():
        raise ValueError("Herdr app home must be absolute.")
    data = app_home / "data"
    for directory in (app_home, data):
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        info = directory.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
            raise ValueError("Unsafe preview asset directory.")
    folder = private_dir(private_dir(data / "dark-night-previews") / base.name)
    for image in images:
        if image["kind"] == "text":
            image.update(text_preview(Path(image["path"])))
            continue
        if image["kind"] != "image":
            continue
        raw = command_json([helper, "--thumbnail", image["path"], "--destination", str(folder)],
                           "Could not preview this image.", clipboard=True)
        item, = raw["attachments"]
        if item.get("path") != image["path"] or not all(
                type(item.get(key)) is int and item[key] > 0 for key in ("width", "height")):
            raise ValueError("Invalid image preview.")
        thumb = owned(folder, item["thumbnail"])
        expanded = owned(folder, item["preview"])
        image.update(thumbnail=thumb["path"], preview=expanded["path"],
                     thumbnail_asset=Path(thumb["path"]).relative_to(app_home.resolve()).as_posix(),
                     preview_asset=Path(expanded["path"]).relative_to(app_home.resolve()).as_posix(),
                     width=item["width"], height=item["height"])
    return {"attachments": images}


def command_json(argv, failure, *, clipboard=False):
    try:
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True,
                                timeout=15 if clipboard else 90)
        data = json.loads(result.stdout)
    except subprocess.TimeoutExpired:
        raise ValueError("The clipboard provider timed out after 15 seconds. Copy the image again." if clipboard else failure) from None
    except (OSError, ValueError):
        raise ValueError(failure) from None
    if isinstance(data, dict):
        error = data.get("error")
        if clipboard and isinstance(error, str) and 0 < len(error) <= 512:
            raise ValueError(safe_text(error))
        if result.returncode == 0 and not error:
            return data
    raise ValueError(failure)


def appearance(home):
    """Resolve the same shared terminal look Herdr uses for every pane."""
    app_home = Path(os.environ.get("HERDR_APP_HOME") or (home or Path.home()) / ".config/herdr-app")
    status = command_json([os.environ.get("HERDR_APP", "herdr-app"), "status"],
                          "Cannot read the active Herdr appearance.")
    name = status.get("layout")
    size = status.get("font_size")
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", name):
        raise ValueError("Herdr has no active layout.")
    if type(size) not in (int, float) or not 0 < size < float("inf"):
        raise ValueError("Herdr has no active terminal size.")

    settings_path = app_home / "settings.json"
    person = json.loads(settings_path.read_text()) if settings_path.exists() else {}
    layout = json.loads((app_home / "layouts" / f"{name}.json").read_text())
    # v0.1.19 Settings::compose takes the shown root's look; ligatures are personal.
    # Of these text fields only size has a layouts/.state click. Status reports
    # its final value, including zoom and the layout-file-vs-click reconciliation.
    # Herdr's Settings::default and Person::default (src/settings.rs v0.1.19).
    defaults = {"font": "JetBrains Mono", "font_weight": 500, "terminal_line_height": 1.0}
    result = defaults.copy()
    for source in (person, layout):
        result.update({key: source[key] for key in defaults if source.get(key) is not None})
    result["terminal_line_height"] = max(0.8, min(2.0, result["terminal_line_height"]))
    result["font_weight"] = max(100, min(900, result["font_weight"]))
    directories = [app_home / "fonts", *sorted((app_home / "mods").glob("*/fonts"))]
    result = {**result, "font_size": size, "font_ligatures": person.get("font_ligatures", False),
            "font_fallback": defaults["font"], "font_directories": [str(path) for path in directories if path.is_dir()]}
    helper = input_state(home, create=False) / "bin/font-metrics"
    if helper.is_file():
        ratio = layout.get("terminal_cell_width", person.get("terminal_cell_width", 1.0))
        style = dict(result, terminal_cell_width=max(0.8, min(2.0, ratio)),
                     bundled_fonts=str(Path(__file__).resolve().parents[2] / "assets/input-fonts"))
        try:
            measured = subprocess.run([str(helper)], input=json.dumps(style).encode(), capture_output=True, timeout=5)
        except subprocess.TimeoutExpired:
            raise ValueError("Terminal font measurement timed out.") from None
        if measured.returncode:
            raise ValueError("Cannot measure the active terminal font.")
        metrics = json.loads(measured.stdout)
        result.update({k: metrics[k] for k in ("row_height", "cell_width", "scale", "resolved_font")})
    return result


# The app names hc reports for these programs. One that runs without having reported a state yet is still an agent.
AGENTS = {"claude": "claude-code", "codex": "codex"}


def silent_agent(foreground):
    """The agent this process is by its program alone: started directly, as a native version install, or by a launcher script
    (`python claude-launch.py`), the way Herdr resumes a chat after a restart. Same rule as silentAgent in mods/input-target.js."""
    name, argv = foreground.get("name") or "", foreground.get("argv") or []
    executable = Path(argv[0]) if argv else Path(name)
    words = [name, executable.name]
    if executable.parent.name == "versions":
        words.append(executable.parent.parent.name)
    if len(argv) > 1 and re.fullmatch(r"(?:python|node|bun|deno)[\d.]*", name.lower()):
        words.append(re.split(r"[-_.]", Path(argv[1]).name)[0])
    return next((AGENTS[word.lower()] for word in words if word.lower() in AGENTS), None)


def check_target(hc, target, terminal=None):
    terminal = terminal or command_json([hc, "get", "--json", target], "Cannot inspect the selected terminal.")
    foreground = terminal.get("foreground") or {}
    status = terminal.get("status") or {}
    if not isinstance(foreground, dict) or not isinstance(status, dict):
        raise ValueError(UNCONFIRMED)
    # A shell can inherit the previous agent's status. Require the current foreground process too.
    shells = {"sh", "bash", "zsh", "fish", "dash", "ksh", "nu", "pwsh", "powershell", "cmd"}
    name = Path(foreground.get("name", "")).stem.lower().lstrip("-")
    if not status and name not in shells and (app := silent_agent(foreground)):  # hc delivers to it, and refuses a question by itself
        status = dict(app=app, state="idle")
        terminal = {**terminal, "status": status}
    if (terminal.get("address") not in {target, target.split("/")[-1]} or terminal.get("state") != "live"
            or not status.get("app") or not name or name in shells
            or status.get("state") not in {"idle", "working", "done", "error"}):  # error: a turn hit the usage limit, the field takes text again
        raise ValueError("Select a live agent terminal ready for input.")
    # hc reports app identity separately from the OS process; launchers and interpreters may own the tty.
    argv = foreground.get("argv") or []
    words = [Path(a).name.lower() for a in argv[:2]]
    if argv:
        executable = Path(argv[0])
        # Native version installs report the release number as the process name.
        if (executable.is_absolute() and executable.name == foreground.get("name")
                and executable.parent.name == "versions" and re.fullmatch(r"\d+(?:[.]\d+)+", executable.name)):
            words.append(executable.parent.parent.name.lower())
    app = re.split(r"[-_ ]", status["app"].lower())[0]
    if not app or not any(re.search(r"(?:^|[-_.])" + re.escape(app) + r"(?:$|[-_.])", word)
                          for word in [name, *words]):
        raise ValueError("The foreground program does not match the reporting agent.")
    return terminal


def load_history(base):
    file = base / "history.json"
    if not file.exists():
        return []
    if file.is_symlink():
        raise ValueError("Unsafe history file.")
    return json.loads(file.read_text())


def delivery_folder(base, delivery):
    if not isinstance(delivery, str) or not re.fullmatch(r"[a-z0-9-]{10,80}", delivery):
        raise ValueError("Invalid delivery identifier.")
    return base / ("delivery-" + delivery)


UNCONFIRMED = "Delivery unconfirmed. Check the terminal before resending."


def prompt_rows(screen):
    if (not isinstance(screen, dict) or screen.get("complete") is not True
            or screen.get("how") != "screen" or not isinstance(screen.get("text"), str)):
        raise ValueError(UNCONFIRMED)
    rows = screen["text"].splitlines()
    rules = [i for i, row in enumerate(rows) if re.fullmatch(r"─{4,}", row)]
    if len(rules) < 2:
        return None
    body = rows[rules[-2] + 1:rules[-1]]
    if not body or not body[0].startswith("❯"):
        return None
    return body


def prompt_body(screen):
    body = prompt_rows(screen)
    if body is None or len(body) != 1:
        return None
    return body[0][1:].strip()


def empty_prompt(hc, target, screen=None):
    """Read the input, including its styled paint when a ghost hint is present."""
    if screen is None:
        screen = command_json([hc, "read", "--json", target], UNCONFIRMED)
    body = prompt_body(screen)
    if body is None:
        return False
    if not body:
        return True
    # hc read strips styles. An initial Claude hint is faint text, whereas an
    # actual draft containing the same words is not. Never whitelist its words.
    viewer = subprocess.Popen([hc, "attach", "--observe", target], stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, bufsize=0)
    selector = selectors.DefaultSelector()
    selector.register(viewer.stdout, selectors.EVENT_READ)
    paint, until = bytearray(), time.monotonic() + .5
    try:
        while time.monotonic() < until and len(paint) < 256 * 1024:
            if selector.select(.05):
                chunk = os.read(viewer.stdout.fileno(), 65536)
                if not chunk:
                    break
                paint.extend(chunk)
                raw_rows = paint.decode("utf-8", errors="replace").splitlines()
                ansi = r"\x1b\[[0-?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)"
                rules = [i for i, row in enumerate(raw_rows)
                         if re.fullmatch(r"─{4,}", re.sub(ansi, "", row))]
                input_rows = raw_rows[rules[-2] + 1:rules[-1]] if len(rules) >= 2 else []
                hints = re.findall(r"❯[ \u00a0]((?:\x1b\[[0-9;]*m)+)([^\x1b\r\n]+)",
                                   input_rows[0]) if len(input_rows) == 1 else []
                if any("\x1b[2m" in style and text.strip() == body for style, text in hints):
                    # Check the live text again after reading the observer paint.
                    return prompt_body(command_json([hc, "read", "--json", target], UNCONFIRMED)) == body
        return False
    finally:
        selector.close()
        viewer.terminate()
        try:
            viewer.wait(timeout=1)
        except subprocess.TimeoutExpired:
            viewer.kill(); viewer.wait()
        viewer.stdout.close()


# A message waits its turn this long: hc holds it while the terminal is busy, and the field shows it as pending with "Send
# now". With the 60 s of press_held_enter and one slow upload (90 s) it stays below the mod's own limit for one send
# (makeRequest in mods/dark-night-input/main.js, 600 s). At 90 s, 5 of 203 sends came back into the field.
WAIT_IN_LINE = 400
ASKED = "The agent shows a question. This message goes out once it is answered."
RECALLED = "Delivery cancelled before typing. Draft preserved."


class Asked(ValueError):
    """hc refused before typing: the agent began to show a question."""


def ready_agent(hc, target, deadline, folder, *, every=1.0):
    """check_target, after any question the agent shows is answered: a message sent meanwhile waits, it doesn't come back."""
    while True:
        terminal = command_json([hc, "get", "--json", target], "Cannot inspect the selected terminal.")
        status = terminal.get("status")
        if not isinstance(status, dict) or status.get("state") != "blocked" or time.monotonic() >= deadline:
            return check_target(hc, target, terminal)
        # An agent that ended can leave "blocked" behind: everything but the question must hold, or it is no use waiting.
        check_target(hc, target, {**terminal, "status": {**status, "state": "idle"}})
        if (folder / "recall").exists():
            raise ValueError(RECALLED)
        (folder / "phase").write_text(ASKED)
        time.sleep(every)


def recall(folder, *, limit=12.0):
    """End a send whose field was reloaded, before its text is offered again. True: that send is over, so the history says
    whether it arrived. A process that died holds no lock, and its folder is cleared here."""
    deadline = time.monotonic() + limit
    while True:
        try:
            (folder / "recall").touch(mode=0o600)
            with (folder / "alive").open("a") as alive:
                fcntl.flock(alive, fcntl.LOCK_EX | fcntl.LOCK_NB)
                shutil.rmtree(folder, ignore_errors=True)
                return True
        except FileNotFoundError:
            return True
        except BlockingIOError:
            if time.monotonic() >= deadline:
                return False
            time.sleep(.05)


def note_return(base, seconds, error):
    """One line per message that came back: when, after how long and why. Never its text."""
    try:
        with (base.parent / "returned.jsonl").open("a") as log:
            os.fchmod(log.fileno(), 0o600)
            log.write(json.dumps(dict(at=int(time.time()), terminal=base.name, seconds=round(seconds, 1), why=str(error)[:200])) + "\n")
    except OSError:
        pass  # the message itself is already back in the field


def send_message(hc, target, payload, folder, *, timeout=WAIT_IN_LINE, cancel_timeout=2, force_timeout=8):
    """Only a confirmed pre-typing cancellation permits a verified-empty replay."""
    force = folder / "force"
    child = subprocess.Popen([hc, "connect"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, bufsize=0)
    selector = selectors.DefaultSelector()
    selector.register(child.stdout, selectors.EVENT_READ)
    deadline, buffer = time.monotonic() + timeout, bytearray()
    identifier, cancelled, forced, timed_out, send_inflight = None, False, False, False, False

    def phase(message):
        (folder / "phase").write_text(message)

    def frame(message):
        data = json.dumps(message).encode()
        packet = memoryview(struct.pack("<IBI", 0, 0, len(data)) + data)
        while packet:
            written = child.stdin.write(packet)
            if not written:
                raise ValueError(UNCONFIRMED)
            packet = packet[written:]
        child.stdin.flush()

    def request(number, method, params):
        frame(dict(jsonrpc="2.0", id=number, method=method, params=params))

    def expire():
        nonlocal timed_out, cancelled, deadline
        if time.monotonic() < deadline and (timed_out or not send_inflight or not (folder / "recall").exists()):
            return
        if send_inflight and not timed_out:
            frame(dict(jsonrpc="2.0", method="$/cancelRequest", params={"id": identifier}))
            cancelled, timed_out = True, True
            deadline = time.monotonic() + cancel_timeout
            phase("Cancelling delivery. Waiting for terminal confirmation.")
            return
        raise ValueError(UNCONFIRMED)

    def read_bytes(count):
        while len(buffer) < count:
            expire()
            if selector.select(.025):
                chunk = os.read(child.stdout.fileno(), 65536)
                if not chunk:
                    raise ValueError(UNCONFIRMED)
                buffer.extend(chunk)
        data = bytes(buffer[:count]); del buffer[:count]
        return data

    def decode(raw):
        try:
            value = json.loads(raw)
        except (ValueError, TypeError):
            raise ValueError(UNCONFIRMED) from None
        if not isinstance(value, dict):
            raise ValueError(UNCONFIRMED)
        return value

    try:
        child.stdin.write(b'{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n')
        child.stdin.flush()
        line = bytearray()
        while not line.endswith(b"\n"):
            line.extend(read_bytes(1))
        if not isinstance(decode(line).get("result"), dict):
            raise ValueError(UNCONFIRMED)
        if (folder / "recall").exists():  # reloaded while a file was uploading: its field offers the text again
            raise ValueError(RECALLED)
        identifier, send_inflight = 1, True
        phase("Waiting for terminal confirmation.")
        request(identifier, "terminal.send", dict(terminal=target, text=payload))
        while True:
            expire()
            if force.exists() and not cancelled and not forced:
                frame(dict(jsonrpc="2.0", method="$/cancelRequest", params={"id": identifier}))
                cancelled = True
                phase("Send now requested. Cancelling the waiting delivery.")
            if not buffer and not selector.select(.025):
                continue
            channel, kind, length = struct.unpack("<IBI", read_bytes(9))
            if length > 16 * 1024 * 1024:
                raise ValueError(UNCONFIRMED)
            raw = read_bytes(length)
            if channel or kind:
                continue
            response = decode(raw)
            if response.get("id") != identifier:
                if "id" not in response and not isinstance(response.get("method"), str):
                    raise ValueError(UNCONFIRMED)
                continue
            if "error" in response:
                error = response["error"]
                data = error.get("data") if isinstance(error, dict) else None
                if not isinstance(data, dict):
                    raise ValueError(UNCONFIRMED)
                # hc looks for a question right before it types, so this refusal means nothing was typed.
                if identifier == 1 and data.get("kind") == "blocked" and " is blocked (" in str(error.get("message")):
                    raise Asked("Select a live agent terminal ready for input.")
                if (cancelled and send_inflight and data.get("kind") == "cancelled"
                        and error.get("message") == "send cancelled before typing"):
                    send_inflight = False
                    if timed_out:
                        raise ValueError(RECALLED)
                    if forced:
                        raise ValueError(UNCONFIRMED)
                    terminal = check_target(hc, target)
                    status = terminal.get("status")
                    if not isinstance(status, dict):
                        raise ValueError(UNCONFIRMED)
                    # A working Claude still edits its input box; only a dialog (blocked) is refused.
                    if status.get("app") != "claude-code" or status.get("state") not in {"idle", "done", "working", "error"}:
                        raise ValueError("Delivery unconfirmed. Clear the Claude terminal draft before resending.")
                    before = command_json([hc, "read", "--json", target], UNCONFIRMED)
                    if prompt_rows(before) is None:
                        raise ValueError("Delivery unconfirmed. Clear the terminal draft manually before resending.")
                    # Ctrl+S stashes the whole draft (any length, restorable with Ctrl+S) without
                    # arrow keys: Down from the last row selects Claude's background-task footer
                    # and later keys stop editing the input. Ctrl+U then ends hc's draft count.
                    # No interrupt key can fire if the program starts working while keys wait.
                    clear = ["ctrl+u"] if empty_prompt(hc, target, before) else ["ctrl+s", "ctrl+u"]
                    identifier, forced = 2, True
                    deadline = time.monotonic() + force_timeout
                    phase("Send now is clearing the terminal draft.")
                    request(identifier, "terminal.keys", dict(terminal=target, keys=clear))
                    continue
                raise ValueError(UNCONFIRMED)
            result = response.get("result")
            if not isinstance(result, dict) or type(result.get("turn")) is not int or result["turn"] < 0:
                raise ValueError(UNCONFIRMED)
            if identifier == 2:
                if not empty_prompt(hc, target):
                    raise ValueError("Delivery unconfirmed. The terminal draft is not empty; nothing was sent.")
                identifier, send_inflight, cancelled = 3, True, False
                deadline = time.monotonic() + force_timeout
                phase("Send now is waiting for terminal confirmation (up to 8 seconds).")
                request(identifier, "terminal.send", dict(terminal=target, text=payload))
                continue
            return
    finally:
        selector.close()
        try:
            child.stdin.close()
        except OSError:
            pass
        child.terminate()
        try:
            child.wait(timeout=2)
        except subprocess.TimeoutExpired:
            child.kill(); child.wait()
        child.stdout.close()


PLACEHOLDER = re.compile(r"\[(?:Image #\d+|Pasted text #\d+[^\]]*)\]")


def held_draft(screen, draft, paths=()):
    """True when Claude's input box still shows exactly this submission unsent; None while pasting.
    Attachment paths count whether Claude kept them as text or turned them into an image chip."""
    rows = prompt_rows(screen)
    if not rows:
        return False
    lines = screen["text"].splitlines()
    rules = [i for i, row in enumerate(lines) if re.fullmatch(r"─{4,}", row)]
    if any("Pasting…" in row for row in lines[rules[-1] + 1:]):
        return None
    shown = " ".join(rows)[1:]
    text = re.sub(r"\s+", "", PLACEHOLDER.sub("", shown))
    if not shown.strip():
        return False
    for path in paths:
        text = text.replace(re.sub(r"\s+", "", path), "", 1)
    # Claude collapses a long paste into a placeholder. hc's draft gate typed into an
    # empty input, so a box holding only placeholders is this submission.
    return text == re.sub(r"\s+", "", draft) or (not text and "[Pasted text #" in shown)


def press_held_enter(hc, target, draft, paths=(), *, settle=1.0, limit=60.0, presses=5, answered=None, stop=None, clear=False):
    """Claude Code can drop the Enter that follows a paste while it attaches an image, runs
    hooks or compacts. Press Enter again, at most `presses` times, only while the input box has
    shown exactly this text for `settle` seconds. False means the text is still held.

    hc answers a send only once a turn started, or after 5 s without one. `answered` is set then, so
    this can watch from the paste on. Until it is set, an empty box means the text is not pasted yet,
    and nothing is pressed unless the box was seen without this text first (`clear`): text that was
    already there is not this submission. `stop` ends the watch of a send that failed."""
    deadline, since = None, None
    while not (stop and stop.is_set()):
        # Read before the screen: an answer that lands in between must not make an old screen final.
        done = answered is None or answered.is_set()
        if done:
            deadline = deadline or time.monotonic() + limit
            if time.monotonic() >= deadline:
                return False
        try:
            held = held_draft(command_json([hc, "read", "--json", target], UNCONFIRMED), draft, paths)
            if held is False:
                if done:
                    return True
                since, clear = None, True
            elif held is None:
                since = None
            elif since is None:
                since = time.monotonic()
            elif presses and (done or clear) and time.monotonic() - since >= settle:
                presses, since = presses - 1, None
                command_json([hc, "keys", "--json", target, "enter"], UNCONFIRMED)
        except ValueError:
            if done:
                return True
            since = None
        time.sleep(.1 if done else .2)
    return True


def send_and_submit(hc, target, payload, folder, draft, paths, **limit):
    """Send, and press a dropped Enter again without waiting for hc's answer. False: still held."""
    try:
        clear = held_draft(command_json([hc, "read", "--json", target], UNCONFIRMED), draft, paths) is False
    except ValueError:
        clear = False
    answered, stop, result = threading.Event(), threading.Event(), []
    watch = threading.Thread(target=lambda: result.append(
        press_held_enter(hc, target, draft, paths, answered=answered, stop=stop, clear=clear)), daemon=True)
    watch.start()
    try:
        send_message(hc, target, payload, folder, **limit)
        answered.set()
        watch.join()
    except BaseException:
        stop.set()
        watch.join()
        raise
    return bool(result and result[0])


def submit(base, target, session, draft, items, delivery):
    folder = delivery_folder(base, delivery)
    folder.mkdir(mode=0o700)
    began = time.monotonic()
    alive = (folder / "alive").open("a")
    fcntl.flock(alive, fcntl.LOCK_EX)  # held until this process ends, however it ends
    try:
        return submit_entry(base, target, session, draft, items, folder)
    except (OSError, ValueError) as error:
        note_return(base, time.monotonic() - began, error)
        raise
    finally:
        # Retire the signal path atomically before removing its contents. A late
        # release cannot add a marker between rmtree's directory scan and rmdir.
        retired = folder.with_name(folder.name + ".done")
        folder.rename(retired)
        shutil.rmtree(retired)
        alive.close()


def submit_entry(base, target, session, draft, items, folder):
    if target != session:
        raise ValueError("The selected terminal changed.")
    draft = safe_text(draft, multiline=True)
    attachments = [owned(base, item) for item in items]
    if not draft.strip() and not attachments:
        raise ValueError("The draft is empty.")
    hc = os.environ.get("HERDR_HC", "hc")
    until = time.monotonic() + float(os.environ.get("HERDR_WAIT_IN_LINE", WAIT_IN_LINE))
    claude = ready_agent(hc, target, until, folder)["status"].get("app") == "claude-code"
    paths = []
    for attachment in attachments:
        path = attachment["path"]
        if "/" in target:
            result = command_json([hc, "put", "--json", target, path], "File transfer failed.")
            path = safe_text(result.get("path"))
            if not path or result.get("bytes") != Path(attachment["path"]).stat().st_size:
                raise ValueError("Incomplete file transfer.")
        paths.append(path)
    if paths:
        ready_agent(hc, target, until, folder)
    payload = "\n".join(([draft] if draft else []) + paths)
    while True:
        left, held = dict(timeout=max(1, until - time.monotonic())), False
        try:
            if claude:
                held = not send_and_submit(hc, target, payload, folder, draft, paths, **left)
            else:
                send_message(hc, target, payload, folder, **left)
            break
        except Asked:
            if time.monotonic() >= until:
                raise
            time.sleep(.5)
            ready_agent(hc, target, until, folder)
    warning = "Claude has not taken this message yet. Check its input before sending more." if held else None
    try:
        with (base / "history.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            entries = load_history(base)
            entries.append(dict(target=target, text=draft, attachments=attachments,
                                delivery=folder.name.removeprefix("delivery-")))
            with tempfile.NamedTemporaryFile(mode="w", dir=base, delete=False) as f:
                json.dump(entries[-100:], f)
                f.flush()
                os.fsync(f.fileno())
            os.replace(f.name, base / "history.json")
    except (OSError, ValueError, AttributeError):
        return {"sent": True, "warning": warning or "Sent, but history could not be saved."}
    return {"sent": True, "warning": warning} if warning else {"sent": True}


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="action", required=True)
    for action in ("skills", "attach", "paste", "send", "release", "recall", "history", "target", "capture-folder", "appearance", "request-folder", "preview"):
        sub = commands.add_parser(action)
        sub.add_argument("--home", type=Path)
        if action not in {"skills", "target", "appearance", "request-folder"}:
            sub.add_argument("--session")
        if action in {"attach", "send", "release", "recall", "appearance", "preview"}:
            sub.add_argument("--input-json", action="store_true")
        if action == "attach":
            sub.add_argument("paths", nargs="*")
        if action == "send":
            sub.add_argument("--target")
            sub.add_argument("--text", default="")
            sub.add_argument("--attachment", action="append", default=[])
    args = parser.parse_args()
    if args.action == "request-folder":
        root = private_dir(input_state(args.home) / "requests")
        return {"destination": tempfile.mkdtemp(prefix="view-", dir=root)}
    if args.action == "appearance":
        return appearance(args.home)
    if args.action == "target":
        app = os.environ.get("HERDR_APP", "herdr-app")
        target = command_json([app, "status"], "Cannot read the active Herdr tab.").get("agent")
        if not isinstance(target, str) or not ADDRESS.fullmatch(target):
            raise ValueError("Select an agent tab in Herdr.")
        check_target(os.environ.get("HERDR_HC", "hc"), target)
        return {"target": target}
    if args.action == "skills":
        return discover(args.home or Path.home())
    data = json.load(sys.stdin) if getattr(args, "input_json", False) else {}
    if not isinstance(data, dict):
        raise ValueError("Expected an input object.")
    session = data.get("session", args.session)
    base = session_dir(args.home, session)
    if args.action == "recall":
        folder = delivery_folder(base, data.get("delivery"))
        if folder.is_symlink():
            raise ValueError("Unsafe delivery directory.")
        return {"ended": recall(folder)}
    if args.action == "release":
        folder = delivery_folder(base, data.get("delivery"))
        try:
            info = folder.lstat()
        except FileNotFoundError:
            return {"released": False}
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid():
            raise ValueError("Unsafe delivery directory.")
        try:
            fd = os.open(folder / "force", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            os.close(fd)
            asked = (folder / "phase").exists() and (folder / "phase").read_text() == ASKED
            message = ASKED if asked else "Send now requested. Waiting for terminal confirmation."
        except FileExistsError:
            try:
                message = (folder / "phase").read_text()
            except OSError:
                message = "Send now is already in progress. Waiting for terminal confirmation."
        except FileNotFoundError:
            return {"released": False}
        return {"released": True, "message": message}
    if args.action == "capture-folder":
        return {"destination": tempfile.mkdtemp(dir=base)}
    if args.action == "history":
        return {"history": load_history(base)}
    if args.action in {"paste", "preview"}:
        helper = os.environ.get("HERDR_CLIPBOARD") or str(input_state(args.home, create=False) / "bin/clipboard")
        if not os.access(helper, os.X_OK):
            raise ValueError("Clipboard helper unavailable.")
        if args.action == "preview":
            values = data.get("attachments")
            if not isinstance(values, list):
                raise ValueError("Expected a list of attachments.")
            return preview(base, values, helper, args.home)
        folder = Path(tempfile.mkdtemp(dir=base))
        try:
            raw = command_json([helper, "--destination", str(folder)], "Could not read the pasteboard.", clipboard=True)
            result = {"attachments": [owned(folder, item) for item in raw.get("attachments", [])]}
            if "text" in raw:
                result["text"] = safe_text(raw["text"], multiline=True)
            if not result["attachments"]:
                shutil.rmtree(folder)
            files = raw.get("files") or []
            if not isinstance(files, list):
                raise ValueError("Invalid clipboard files.")
            if files:
                result["attachments"] += attach(base, files)["attachments"]
            return result
        except Exception:
            shutil.rmtree(folder)
            raise
    inputs = data.get("attachments", args.paths if args.action == "attach" else args.attachment)
    if not isinstance(inputs, list):
        raise ValueError("Expected a list of attachments.")
    if args.action == "attach":
        return attach(base, inputs)
    return submit(base, data.get("target", args.target), session, data.get("text", args.text), inputs,
                  data.get("delivery") or uuid.uuid4().hex)


if __name__ == "__main__":
    try:
        print(json.dumps(main()))
    except (ValueError, OSError, KeyError, TypeError, RuntimeError):
        # Avoid echoing private drafts, source paths or subprocess argv on errors.
        error = sys.exc_info()[1]
        message = str(error) if type(error) is ValueError else "Invalid input or unavailable local resource."
        print(json.dumps({"error": message}))
        sys.exit(1)
