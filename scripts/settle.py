#!/usr/bin/env python3
"""settle.py: wait until a Herdr terminal has taken its pane's size and its program has drawn at it.

  settle.py size <t>            print COLSxROWS once `hc get <t>` reports the same cols/rows for QUIET s
  settle.py screen <t> <size>   wait until the last screen of `hc read <t>` was drawn at <size>:
                                a full-width rule (a line of ─ exactly cols long) is on it, and the
                                terminal is still <size>. --text X waits for X instead of a rule.

Fails loudly (exit 1, a message on stderr) after TIMEOUT s; never a fixed sleep. A screenshot taken
before this passes shows text laid out for the old, smaller terminal.
"""
import json, os, subprocess, sys, time

QUIET = float(os.environ.get("SETTLE_QUIET", "1"))
TIMEOUT = float(os.environ.get("SETTLE_TIMEOUT", "30"))


def size(t):
    d = json.loads(subprocess.run(["hc", "get", t, "--json"], capture_output=True, text=True, check=True).stdout)
    return f'{d["cols"]}x{d["rows"]}' if d.get("cols") and d.get("rows") else None


def fail(msg):
    print(f"settle: {msg}", file=sys.stderr)
    sys.exit(1)


def wait_size(t):
    end, last, since = time.monotonic() + TIMEOUT, None, 0.0
    while time.monotonic() < end:
        now = size(t)
        if now != last:
            last, since = now, time.monotonic()
        elif now and time.monotonic() - since >= QUIET:
            return now
        time.sleep(0.1)
    fail(f"{t} did not keep one size for {QUIET:g} s within {TIMEOUT:g} s (last {last})")


def wait_screen(t, want, text=None):
    cols, rows = map(int, want.split("x"))
    end, seen = time.monotonic() + TIMEOUT, ""
    while time.monotonic() < end:
        screen = subprocess.run(["hc", "read", t], capture_output=True, text=True).stdout.splitlines()[-rows:]
        seen = "\n".join(screen)
        drawn = (text in seen) if text else any(line.strip() == "─" * cols for line in screen)
        if drawn and size(t) == want:
            return
        time.sleep(0.2)
    fail(f"{t} did not draw at {want} within {TIMEOUT:g} s; its screen ends:\n{seen[-600:]}")


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) == 2 and a[0] == "size":
        print(wait_size(a[1]))
    elif len(a) in (3, 5) and a[0] == "screen":
        wait_screen(a[1], a[2], a[4] if len(a) == 5 and a[3] == "--text" else None)
    else:
        fail("usage:\n" + __doc__)
