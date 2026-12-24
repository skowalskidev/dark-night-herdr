# Wait beacon, version 1

How a process says "I wait on purpose, and this is why", so the Agents list shows its task as **queued** and not as stale.
This page is the one description of the format. Dark Night reads it; any program may write it.

A waiting process writes one file, `~/.local/state/herdr/waits/<pid>.json`, holding one line of JSON, and removes it when the wait ends.
Example: [wait-beacon.sample.json](wait-beacon.sample.json).

| Field | Needed | Meaning |
|---|---|---|
| `v` | no | version of this format, `1` |
| `pid` | yes | process id of the waiting process; it must still run |
| `beat` | yes | when the file was last written, in seconds since 1970 |
| `every` | no | seconds between two writes, 60 when it is missing |
| `what` | no | what waits, 2 to 6 words |
| `reason` | no | what it waits for |
| `since` | no | when the wait began, in seconds since 1970 |
| `state`, `until` | no | for other readers; Dark Night doesn't read them |

- A beacon counts while its process runs and `beat` is newer than 2 x `every` + 60 seconds. Otherwise it is ignored.
- `what` and `reason` are shown on screen: one line, at most 120 characters, never a command, a path or a secret.
- New fields may be added; a reader ignores what it doesn't know. A field that changes its meaning gets a new `v`.

The agent config [dotagents](https://github.com/skowalskidev/dotagents) writes them with `bin/wait_beacon.py`.
