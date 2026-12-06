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


def image_file(path):
    if not path.is_file() or path.is_symlink():
        raise ValueError("Choose a regular image file.")
    with path.open("rb") as f:
        h = f.read(32)
    if not (h.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF87a", b"GIF89a",
                          b"II*\0", b"MM\0*", b"BM")) or h[:4] == b"RIFF" and h[8:12] == b"WEBP"
            or h[4:8] == b"ftyp" and h[8:12] in
            {b"heic", b"heix", b"hevc", b"hevx", b"mif1", b"msf1", b"avif", b"avis"}):
        raise ValueError("Unrecognized image format.")


def owned(base, value):
    raw = value["path"] if isinstance(value, dict) else value
    path = Path(safe_text(raw))
    if not path.is_absolute() or not path.resolve().is_relative_to(base.resolve()) or path.is_symlink():
        raise ValueError("Attachment belongs to another session.")
    image_file(path)
    if path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077:
        raise ValueError("Attachment must be private.")
    name = safe_text(value.get("name", path.name) if isinstance(value, dict) else path.name)
    if not name or name != Path(name).name:
        raise ValueError("Invalid attachment name.")
    return {"name": name, "path": str(path.resolve())}


def attach(base, values):
    folder = Path(tempfile.mkdtemp(dir=base))
    result = []
    try:
        for value in values:
            source = Path(safe_text(value))
            image_file(source)
            dest = Path(tempfile.mkdtemp(dir=folder)) / source.name
            with source.open("rb") as src, dest.open("xb") as out:
                shutil.copyfileobj(src, out)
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


def check_target(hc, target):
    terminal = command_json([hc, "get", "--json", target], "Cannot inspect the selected terminal.")
    foreground = terminal.get("foreground") or {}
    status = terminal.get("status") or {}
    # A shell can inherit the previous agent's status. Require the current foreground process too.
    shells = {"sh", "bash", "zsh", "fish", "dash", "ksh", "nu", "pwsh", "powershell", "cmd"}
    name = Path(foreground.get("name", "")).stem.lower().lstrip("-")
    if (terminal.get("address") not in {target, target.split("/")[-1]} or terminal.get("state") != "live"
            or not status.get("app") or not name or name in shells
            or status.get("state") not in {"idle", "working", "done"}):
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


def send_message(hc, target, payload, folder):
    """Cancel cooperatively: only a definitive before-typing cancellation permits replay."""
    force = folder / "force"
    child = subprocess.Popen([hc, "connect"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.DEVNULL, bufsize=0)
    selector = selectors.DefaultSelector()
    selector.register(child.stdout, selectors.EVENT_READ)
    deadline, buffer = time.monotonic() + 90, bytearray()

    def read_bytes(count):
        while len(buffer) < count:
            if time.monotonic() >= deadline:
                raise ValueError("Delivery unconfirmed. Check the terminal before resending.")
            if selector.select(0.05):
                chunk = os.read(child.stdout.fileno(), 65536)
                if not chunk:
                    raise ValueError("Delivery unconfirmed. Check the terminal before resending.")
                buffer.extend(chunk)
        data = bytes(buffer[:count])
        del buffer[:count]
        return data

    def frame(message):
        data = json.dumps(message).encode()
        packet = memoryview(struct.pack("<IBI", 0, 0, len(data)) + data)
        while packet:
            written = child.stdin.write(packet)
            if not written:
                raise ValueError("Delivery unconfirmed. Check the terminal before resending.")
            packet = packet[written:]
        child.stdin.flush()

    def request(identifier, method, params):
        frame(dict(jsonrpc="2.0", id=identifier, method=method, params=params))

    try:
        child.stdin.write(b'{"jsonrpc":"2.0","id":0,"method":"hello","params":{"framed":true}}\n')
        child.stdin.flush()
        line = bytearray()
        while not line.endswith(b"\n"):
            line.extend(read_bytes(1))
        if "result" not in json.loads(line):
            raise ValueError("The installed hc does not support safe Send now.")
        identifier, cancelled, forced = 1, False, False
        request(identifier, "terminal.send", dict(terminal=target, text=payload))
        while True:
            # This marker belongs to THIS send only. A late click after its reply
            # cannot start a key command or affect the next queue entry.
            if force.exists() and not cancelled and not forced:
                frame(dict(jsonrpc="2.0", method="$/cancelRequest", params={"id": identifier}))
                cancelled = True
            if not buffer and not selector.select(0.05):
                if time.monotonic() >= deadline:
                    raise ValueError("Delivery unconfirmed. Check the terminal before resending.")
                continue
            channel, kind, length = struct.unpack("<IBI", read_bytes(9))
            if length > 16 * 1024 * 1024:
                raise ValueError("Invalid hc response.")
            raw = read_bytes(length)
            if channel or kind:
                continue
            response = json.loads(raw)
            if response.get("id") != identifier:
                continue
            error = response.get("error")
            if error:
                if (cancelled and not forced and error.get("data", {}).get("kind") == "cancelled"
                        and error.get("message") == "send cancelled before typing"):
                    check_target(hc, target)
                    identifier, forced = 2, True
                    request(identifier, "terminal.keys", dict(terminal=target, keys=["ctrl+u"]))
                    continue
                raise ValueError("Delivery unconfirmed. Check the terminal before resending.")
            if identifier == 2:
                identifier = 3
                request(identifier, "terminal.send", dict(terminal=target, text=payload))
                continue
            result = response.get("result")
            if not isinstance(result, dict) or not isinstance(result.get("turn"), int):
                raise ValueError("Delivery unconfirmed. Check the terminal before resending.")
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
            child.kill()
            child.wait()
        child.stdout.close()


def submit(base, target, session, draft, items, delivery):
    folder = delivery_folder(base, delivery)
    folder.mkdir(mode=0o700)
    try:
        return submit_entry(base, target, session, draft, items, folder)
    finally:
        # Retire the signal path atomically before removing its contents. A late
        # release cannot add a marker between rmtree's directory scan and rmdir.
        retired = folder.with_name(folder.name + ".done")
        folder.rename(retired)
        shutil.rmtree(retired)


def submit_entry(base, target, session, draft, items, folder):
    if target != session:
        raise ValueError("The selected terminal changed.")
    draft = safe_text(draft, multiline=True)
    attachments = [owned(base, item) for item in items]
    if not draft.strip() and not attachments:
        raise ValueError("The draft is empty.")
    hc = os.environ.get("HERDR_HC", "hc")
    check_target(hc, target)
    paths = []
    for attachment in attachments:
        path = attachment["path"]
        if "/" in target:
            result = command_json([hc, "put", "--json", target, path], "Image transfer failed.")
            path = safe_text(result.get("path"))
            if not path or result.get("bytes") != Path(attachment["path"]).stat().st_size:
                raise ValueError("Incomplete image transfer.")
        paths.append(path)
    if paths:
        check_target(hc, target)
    payload = "\n".join(([draft] if draft else []) + paths)
    send_message(hc, target, payload, folder)
    try:
        with (base / "history.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            entries = load_history(base)
            entries.append(dict(target=target, text=draft, attachments=attachments))
            with tempfile.NamedTemporaryFile(mode="w", dir=base, delete=False) as f:
                json.dump(entries[-100:], f)
                f.flush()
                os.fsync(f.fileno())
            os.replace(f.name, base / "history.json")
    except (OSError, ValueError, AttributeError):
        return {"sent": True, "warning": "Sent, but history could not be saved."}
    return {"sent": True}


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="action", required=True)
    for action in ("skills", "attach", "paste", "send", "release", "history", "target", "capture-folder", "appearance", "request-folder", "preview"):
        sub = commands.add_parser(action)
        sub.add_argument("--home", type=Path)
        if action not in {"skills", "target", "appearance", "request-folder"}:
            sub.add_argument("--session")
        if action in {"attach", "send", "release", "appearance", "preview"}:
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
        except FileExistsError:
            pass
        except FileNotFoundError:
            return {"released": False}
        return {"released": True}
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
