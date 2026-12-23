import assert from "node:assert/strict";
import { lstatSync, readFileSync, realpathSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import test from "node:test";
import { attentionGlyph, machineOf, needsAttention, statusColor, summarize, workerStatus } from "../sidebar.js";

const local = { address: "t1", status: "idle" };
const cloud = { address: "build/t2", status: "blocked" };
const expected = (local, cloud, needsAttention) => ({ local, cloud, needsAttention, total: local + cloud });

test("empty population", () => assert.deepEqual(summarize([]), expected(0, 0, 0)));
test("local workers use bare addresses", () => assert.deepEqual(summarize([local]), expected(1, 0, 0)));
test("multiple remote machines share the cloud count", () => {
  assert.deepEqual(summarize([cloud, { address: "test/t3" }]), expected(0, 2, 1));
});
test("explicit machine metadata takes precedence", () => {
  assert.equal(machineOf({ ...local, machine: "build" }), "build");
  assert.equal(machineOf({ ...cloud, machine: null }), null);
  assert.equal(machineOf({ ...cloud, machine: undefined }), "build");
});
test("folded and expanded descendants count the same workers", () => {
  const rows = [cloud, { ...local, status: "working" }, { ...cloud }];
  assert.deepEqual(summarize(rows), expected(1, 1, 1));
});
test("headers retain their row total and include blocked nested descendants", () => {
  const node = { ...local, children: [{ address: "t7", children: [cloud] }] };
  assert.deepEqual(summarize([node]), expected(1, 0, 1));
  assert.deepEqual(summarize([node, cloud]), expected(1, 1, 1));
});
test("overlapping pinned trees and cycles never inflate totals", () => {
  const child = { ...cloud };
  const parent = { ...local, children: [child] };
  child.children = [parent];
  assert.deepEqual(summarize([parent, child, parent]), expected(1, 1, 1));
});
test("attention matches row status after pane status overrides raw reports", () => {
  const record = { address: "test/t8", status: "error" };
  assert.equal(workerStatus(record, new Map()), "blocked");
  assert.equal(workerStatus(record, new Map([[record.address, "idle"]])), "idle");
  assert.equal(workerStatus({ ...record, status: "done" }, new Map()), "idle");
  assert.equal(needsAttention("working"), false);
  assert.equal(attentionGlyph, "!");
  assert.equal(statusColor({ blocked: "red" }, "blocked"), "red");
});
test("sidebar helpers each have one implementation across the mod sources", () => {
  const mods = fileURLToPath(new URL("..", import.meta.url));
  const files = readdirSync(mods, { recursive: true }).filter(x => /\.js$/.test(x));
  const sources = [...new Set(files.map(file => realpathSync(join(mods, file))))];
  for (const name of ["summarize", "machineOf", "needsAttention", "statusColor", "workerStatus", "roleFor", "roleIndex"]) {
    const owners = sources.filter(path => new RegExp(`(?:function|const|let)\\s+${name}\\b`).test(readFileSync(path, "utf8")));
    assert.equal(owners.length, 1, name);
  }
  for (const mod of ["dark-night-agents", "dark-night-spaces"]) {
    const source = readFileSync(join(mods, mod, "main.js"), "utf8");
    assert.doesNotMatch(source, /(?:address|addr)\.(?:split|includes|indexOf)\(["']\/["']\)|child\(String\((?:subs|g\.members)\.length\)\)|roles\.find(?:Index)?\(/);
    for (const helper of ["roles.js", "sidebar.js", "background.js", "profiles.js", "profile-ui.js", "settle.js", "remote.js"]) {
      const path = join(mods, mod, helper);
      assert.ok(lstatSync(path).isSymbolicLink());
      assert.equal(realpathSync(path), resolve(mods, helper));
    }
  }
});
