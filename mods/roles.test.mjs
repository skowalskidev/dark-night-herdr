// node mods/roles.test.mjs: the role rules the sidebar mods share (mods/roles.js).
// A role's exact space, or that name after a prefix and one space ("Acme Orchestrator"), is marked;
// a missing or broken roles file means stock Herdr; a changed or removed file shows at once.
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseRoles, roleFor, rolesFile, readRoles, followRoles } from "./roles.js";

setTimeout(() => { console.error("roles.test: no roles update within 5 s (stale roles kept?)"); process.exit(1); }, 5000).unref();

const here = dirname(fileURLToPath(import.meta.url));
const example = parseRoles(readFileSync(join(here, "../agent-roles.example.json"), "utf8"));
assert.equal(roleFor(example, "Orchestrator"), "orchestrator");
assert.equal(roleFor(example, "Reviewer"), "reviewer");
for (const w of ["SRE walk fix", "Tabs pill fix", "Belt prep #1557", "orchestrator", "Orchestrator 2", "Reviewer queue", "", undefined])
  assert.equal(roleFor(example, w), null, `worker ${JSON.stringify(w)} got a role`);
// A profile's own role spaces: "<prefix> <role space>", the role space as the whole final word(s).
assert.equal(roleFor(example, "Acme Orchestrator"), "orchestrator");
assert.equal(roleFor(example, "Client Reviewer"), "reviewer");
assert.equal(roleFor(example, "Acme Client Orchestrator"), "orchestrator");
for (const w of ["Orchestrator notes", "AcmeOrchestrator", "Acme  Orchestrator", " Orchestrator", "Acme orchestrator", "Acme Orchestrator 2", "Acme Orchestrator\n", "Reviewer Orchestrator x"])
  assert.equal(roleFor(example, w), null, `${JSON.stringify(w)} got a role`);
// An exact name wins over a prefixed one; then the longest role space that ends the name.
const nested = [{ role: "reviewer", space: "Reviewer" }, { role: "orchestrator", space: "Code Reviewer" }];
assert.equal(roleFor(nested, "Code Reviewer"), "orchestrator");
assert.equal(roleFor(nested, "Acme Code Reviewer"), "orchestrator");
assert.equal(roleFor(nested, "Acme Reviewer"), "reviewer");
for (const bad of [null, "", "{", "[]", '{"roles":{}}', '{"roles":[{"role":1,"space":"X"}]}'])
  assert.deepEqual(parseRoles(bad), [], `bad file ${bad}`);
assert.deepEqual(parseRoles('{"roles":[{"role":"worker","space":null},{"role":"reviewer","space":"Reviewer"}]}').map((r) => r.role), ["reviewer"]);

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
