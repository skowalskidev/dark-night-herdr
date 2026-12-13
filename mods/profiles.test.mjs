// node --test mods/profiles.test.mjs: the profile sections of the Spaces sidebar (mods/profiles.js).
// No settings key or a failing command means today's sidebar; the folder reaches the command as $1 only.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCommand, parseEditCommand, readCommand, readCommands, commandArgs, editArgs, runEdit, parseProfile, groupByProfile, labelProfile, labelValue, pickProfile, spaceLabelProfiles, orderSections } from "./profiles.js";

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

test("an agent's profile: its Herdr label first, then its folder's", () => {
  assert.deepEqual(labelProfile({ role: "orchestrator", profile: "acme" }), { name: "acme", label: "acme", kind: null });
  assert.deepEqual(labelProfile(["role=reviewer", "profile=client"]), { name: "client", label: "client", kind: null });
  for (const none of [null, undefined, {}, [], { profile: "" }, { profile: 3 }, ["role=reviewer"], "profile=acme"])
    assert.equal(labelProfile(none), null, JSON.stringify(none));
  const folder = { name: "acme", label: "Acme", kind: "work" };
  assert.deepEqual(pickProfile(labelProfile({ profile: "acme" }), folder), folder, "a label takes the command's display label");
  assert.deepEqual(pickProfile(labelProfile({ profile: "client" }), folder), { name: "client", label: "client", kind: null }, "the label wins");
  assert.deepEqual(pickProfile(null, folder), folder);
  assert.equal(pickProfile(null, undefined), null);
});

test("Team: one section per profile with role agents, headers only with two or more", () => {
  const agent = (address, profile) => ({ address, profile });
  const team = [agent("t1", me), agent("t2", acme), agent("t3", client), agent("t4", me), agent("t5", acme), agent("t6", client)];
  const { headers, sections } = groupByProfile(team, (a) => a.profile);
  assert.equal(headers, true);
  assert.deepEqual(sections.map((s) => [s.label, s.rows.map((a) => a.address)]), [["Personal", ["t1", "t4"]], ["Acme", ["t2", "t5"]], ["Client", ["t3", "t6"]]]);
  assert.equal(groupByProfile([agent("t1", me), agent("t4", me)], (a) => a.profile).headers, false);
});

test("extra fields after the class are ignored (no colours)", () => {
  assert.deepEqual(parseProfile({ code: 0, stdout: "acme\tAcme\twork\tansi4\n" }), { name: "acme", label: "Acme", kind: "work" });
  const { sections } = groupByProfile([row(1, acme), row(2, client)], (r) => r.profile);
  for (const section of sections) assert.deepEqual(Object.keys(section).sort(), ["label", "name", "rows"]);
});

test("a section takes the command's label over a bare label's", () => {
  const bare = { name: "acme", label: "acme", kind: null };
  const full = { name: "acme", label: "Acme", kind: "work" };
  const { sections } = groupByProfile([row(1, bare), row(2, client), row(3, full)], (r) => r.profile);
  assert.equal(sections[0].label, "Acme");
});

test("profile_edit_command: the name and new label go in as $1 $2, never into the script text", async () => {
  assert.equal(parseEditCommand('{"profile_edit_command":"edit \\"$1\\""}'), 'edit "$1"');
  for (const bad of [null, "{}", '{"profile_edit_command":""}', '{"profile_edit_command":1}']) assert.equal(parseEditCommand(bad), null);
  const value = `Acme "Labs"; echo pwned $HOME`;
  const args = editArgs(`printf '%s|%s' "$1" "$2"`, "acme", value);
  assert.ok(!args[1].includes(value));
  assert.equal(execFileSync("/bin/sh", args, { encoding: "utf8" }), `acme|${value}`);
  const calls = [];
  const exec = async (cmd, a) => { calls.push([cmd, ...a]); return { code: a[4] === "fails" ? 1 : 0 }; };
  assert.equal(await runEdit(exec, "t", "acme", " Acme Labs "), true);
  assert.deepEqual(calls[0].slice(-2), ["acme", "Acme Labs"]);
  assert.equal(await runEdit(exec, "t", "acme", "fails"), false, "a failing command");
  assert.equal(await runEdit(exec, null, "acme", "x"), false, "no key");
  assert.equal(await runEdit(exec, "t", "acme", "  "), false, "an empty name");
  assert.equal(await runEdit(async () => { throw new Error("gone"); }, "t", "acme", "x"), false);
  const app = mkdtempSync(join(tmpdir(), "profiles-"));
  writeFileSync(join(app, "settings.json"), '{"profile_command":"p {folder}","profile_edit_command":"e"}');
  const api = { appHome: () => app, readTextFile: async (p) => (await import("node:fs")).readFileSync(p, "utf8") };
  assert.deepEqual(await readCommands(api), { command: "p {folder}", edit: "e" });
  rmSync(app, { recursive: true });
});

test("a space's profile from any of its terminals' labels, on any machine", () => {
  const spaces = [
    { id: "s1", tabs: [{ id: "t1" }] },
    { id: "box/s2", machine: "box", tabs: [{ id: "box/t2" }] },
    { id: "s3", tabs: [{ id: "t3" }] },
    { id: "s4", tabs: [{ id: "t4" }] },
  ];
  const panes = [{ pane: "p1", tab: "t1", terminal: "a1" }, { pane: "p2", tab: "box/t2", terminal: "box/a2" }, { pane: "p3", tab: "t3", terminal: "a3" }, { pane: "p4", tab: "t4", terminal: "a4" }];
  const terminals = [
    { address: "a1", labels: { role: "orchestrator" } },
    { address: "w1", parent: "a1", labels: ["profile=acme"] },
    { address: "box/a2", labels: { profile: "client" } },
    { address: "a3", labels: { profile: "me" } },
    { address: "w3", parent: "a3", labels: { profile: "acme" } },
    { address: "a4", labels: null },
    { address: "orphan", parent: "gone", labels: { profile: "acme" } },
  ];
  const got = spaceLabelProfiles({ spaces, panes, terminals });
  assert.equal(got.get("s1").name, "acme", "a background worker's label counts for its parent's space");
  assert.equal(got.get("box/s2").name, "client", "remote spaces too");
  assert.equal(got.get("s3").name, "me", "a pane terminal decides before a worker");
  assert.equal(got.has("s4"), false);
  assert.equal(spaceLabelProfiles({}).size, 0);
  assert.equal(spaceLabelProfiles({ spaces: null, panes: [null], terminals: [null, {}] }).size, 0);
  assert.equal(labelValue({ project: "atlas" }, "project"), "atlas");
  assert.equal(labelValue(["project=atlas"], "project"), "atlas");
  assert.equal(labelValue({ project: " " }, "project"), null);
});

test("Team's sections follow the Spaces list's profile order, unlabelled last", () => {
  const rows = [row(1, client), row(2, acme), row(3, null), row(4, me), row(5, client)];
  const order = { 1: 5, 2: 3, 3: 0, 4: 1, 5: 2 };
  const { sections } = orderSections(groupByProfile(rows, (r) => r.profile), (r) => order[r.id]);
  assert.deepEqual(sections.map((s) => s.name), ["me", "client", "acme", null]);
  const one = groupByProfile([row(1, acme)], (r) => r.profile);
  assert.equal(orderSections(one, () => 0), one);
  assert.deepEqual(orderSections(groupByProfile([row(1, acme), row(2, client)], (r) => r.profile), () => -1).sections.map((s) => s.name), ["acme", "client"], "unknown keeps order");
});

