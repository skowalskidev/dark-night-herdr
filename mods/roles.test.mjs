// node mods/roles.test.mjs: the role rules the three mods share (mods/roles.js).
// Only a role's exact space is marked and pings; a role agent's sub-agents and every worker stay quiet;
// a missing or broken roles file means stock Herdr; a changed or removed file shows at once.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRoles, roleFor, rolesFile, readRoles, followRoles, pings, pingFor } from "./roles.js";

setTimeout(() => { console.error("roles.test: no roles update within 5 s (stale roles kept?)"); process.exit(1); }, 5000).unref();

const here = dirname(fileURLToPath(import.meta.url));
const example = parseRoles(readFileSync(join(here, "../agent-roles.example.json"), "utf8"));
assert.equal(roleFor(example, "Orchestrator"), "orchestrator");
assert.equal(roleFor(example, "Reviewer"), "reviewer");
for (const w of ["SRE walk fix", "Tabs pill fix", "Belt prep #1557", "orchestrator", "Orchestrator 2", "Reviewer queue", "", undefined])
  assert.equal(roleFor(example, w), null, `worker ${JSON.stringify(w)} got a role`);
for (const bad of [null, "", "{", "[]", '{"roles":{}}', '{"roles":[{"role":1,"space":"X"}]}'])
  assert.deepEqual(parseRoles(bad), [], `bad file ${bad}`);
assert.deepEqual(parseRoles('{"roles":[{"role":"worker","space":null},{"role":"reviewer","space":"Reviewer"}]}').map((r) => r.role), ["reviewer"]);

const kids = new Set(["t3b"]);
assert.equal(pings(example, { address: "t34", space_name: "Reviewer" }, kids), true);
assert.equal(pings(example, { address: "t3b", space_name: "Reviewer" }, kids), false, "a sub-agent is a worker");
assert.equal(pings(example, { address: "t9", space_name: "Star chart" }, kids), false);
assert.equal(pings([], { address: "t9", space_name: "Star chart" }, kids), true, "no roles file: stock Herdr");
assert.equal(pingFor("working", "done"), "done");
assert.equal(pingFor("working", "blocked"), "blocked");
assert.equal(pingFor("working", "idle"), null, "a finish the person watched stays quiet, as in Herdr");
assert.equal(pingFor("done", "idle"), null);

// Where the roles live: settings.json agent_roles (~/, absolute or relative to Herdr's folder), else agent-roles.json.
const home = mkdtempSync(join(tmpdir(), "roles-")), app = join(home, "herdr"); mkdirSync(app);
const api = {
  home: () => home, appHome: () => app,
  readTextFile: async (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } },
  watchFolder: (p) => new Promise((res) => { const w = watch(p, () => { w.close(); res([]); }); }),
};
assert.equal(await rolesFile(api), join(app, "agent-roles.json"));
writeFileSync(join(app, "settings.json"), '{"agent_roles":"~/cfg/roles.json"}');
assert.equal(await rolesFile(api), join(home, "cfg/roles.json"));
writeFileSync(join(app, "settings.json"), '{"agent_roles":"team.json"}');
assert.equal(await rolesFile(api), join(app, "team.json"));
writeFileSync(join(app, "settings.json"), "{}");

const file = join(app, "agent-roles.json");
writeFileSync(file, '{"roles":[{"role":"reviewer","space":"Star chart"}]}');
assert.equal(roleFor(await readRoles(api), "Star chart"), "reviewer");
const seen = [];
const next = () => new Promise((res) => { const n = seen.length; const t = setInterval(() => { if (seen.length > n) { clearInterval(t); res(seen.at(-1)); } }, 10); });
let wait = next();
followRoles(api, (r) => seen.push(r));
assert.equal(roleFor(await wait, "Star chart"), "reviewer");
wait = next(); rmSync(file);
assert.equal(roleFor(await wait, "Star chart"), null, "a removed file must clear the marks");
rmSync(home, { recursive: true });
console.log("roles.test: all passed");
process.exit(0);
