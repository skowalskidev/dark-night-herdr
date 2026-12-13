// node --test mods/profiles.test.mjs: the profile sections of the Spaces sidebar (mods/profiles.js).
// No settings key or a failing command means today's sidebar; the folder reaches the command as $1 only.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCommand, readCommand, commandArgs, parseProfile, groupByProfile } from "./profiles.js";

test("the command comes from settings.json profile_command, else none", async () => {
  assert.equal(parseCommand('{"profile_command":"which --cwd {folder}"}'), "which --cwd {folder}");
  for (const bad of [null, "", "{", "[]", "{}", '{"profile_command":""}', '{"profile_command":"  "}', '{"profile_command":3}', '{"profile_command":["a"]}'])
    assert.equal(parseCommand(bad), null, `settings ${bad}`);
  const app = mkdtempSync(join(tmpdir(), "profiles-"));
  const api = { appHome: () => app, readTextFile: async (p) => { try { return (await import("node:fs")).readFileSync(p, "utf8"); } catch { return null; } } };
  assert.equal(await readCommand(api), null, "no settings.json");
  writeFileSync(join(app, "settings.json"), '{"zoom":1.2,"profile_command":"p {folder}"}');
  assert.equal(await readCommand(api), "p {folder}");
  assert.equal(await readCommand({ appHome: () => app, readTextFile: async () => { throw new Error("gone"); } }), null);
  rmSync(app, { recursive: true });
});

test("the folder reaches the command as $1, never as script text", () => {
  const folder = `/tmp/it's a "$HOME" folder; echo pwned`;
  const args = commandArgs("printf 'acme\\tAcme\\twork\\t%s\\n' {folder}", folder);
  assert.equal(args[0], "-c");
  assert.ok(!args[1].includes(folder));
  const out = execFileSync("/bin/sh", args, { encoding: "utf8" });
  assert.equal(out, `acme\tAcme\twork\t${folder}\n`);
  assert.deepEqual(parseProfile({ code: 0, stdout: out }), { name: "acme", label: "Acme", kind: "work" });
  // A template without {folder} still gets it as $1.
  assert.equal(execFileSync("/bin/sh", commandArgs('printf "%s" "$1"', "/x y"), { encoding: "utf8" }), "/x y");
});

test("a failing or empty command means no profile", () => {
  assert.equal(parseProfile({ code: 1, stdout: "acme\tAcme\twork\n" }), null);
  assert.equal(parseProfile({ code: 0, stdout: "" }), null);
  assert.equal(parseProfile({ code: 0, stdout: "\tAcme\n" }), null);
  assert.equal(parseProfile(null), null);
  assert.deepEqual(parseProfile({ code: 0, stdout: "client\n" }), { name: "client", label: "client", kind: null });
  assert.deepEqual(parseProfile({ code: 0, stdout: "me\tPersonal\tpersonal\nextra\n" }), { name: "me", label: "Personal", kind: "personal" });
});

const acme = { name: "acme", label: "Acme" }, client = { name: "client", label: "Client" }, me = { name: "me", label: "Personal" };
const row = (id, profile, tree = null) => ({ id, profile, tree });
const ids = (s) => s.rows.map((r) => r.id);

test("one section per profile in first-seen order, unresolved last and unlabelled", () => {
  const rows = [row(1, acme), row(2, client), row(3, null), row(4, acme), row(5, me), row(6, undefined)];
  const { headers, sections } = groupByProfile(rows, (r) => r.profile);
  assert.equal(headers, true);
  assert.deepEqual(sections.map((s) => [s.name, s.label]), [["acme", "Acme"], ["client", "Client"], ["me", "Personal"], [null, null]]);
  assert.deepEqual(sections.map(ids), [[1, 4], [2], [5], [3, 6]]);
});

test("a worktree row stays with its checkout's section", () => {
  const rows = [row(1, acme), row(2, client, "├─"), row(3, null, "└─"), row(4, client), row(5, acme, "└─")];
  const { sections } = groupByProfile(rows, (r) => r.profile);
  assert.deepEqual(sections.map(ids), [[1, 2, 3], [4, 5]]);
});

test("headers only with more than one profile: else today's list, in order", () => {
  for (const rows of [[], [row(1, null), row(2, undefined)], [row(1, acme), row(2, null), row(3, acme)]]) {
    const { headers, sections } = groupByProfile(rows, (r) => r.profile);
    assert.equal(headers, false);
    assert.equal(sections.length, 1);
    assert.equal(sections[0].name, null);
    assert.deepEqual(ids(sections[0]), rows.map((r) => r.id));
  }
});
