// node --test mods/settle.test.mjs: which quiet agent tabs the Agents sidebar settles (mods/settle.js).
import test from "node:test";
import assert from "node:assert/strict";
import { IDLE_MS, idleFrom, lastActivity, tabsToSettle } from "./settle.js";

const now = 10 * IDLE_MS;
const old = now - IDLE_MS - 1;
const tab = (id, extra = {}) => ({ id, settled: false, changed_at: null, ...extra });
const agent = (tabId, since, status = "idle") => ({ tab: tabId, since, status });

test("a tab whose agents are all quiet for 3 days is settled once", () => {
  const tabs = [tab("t1"), tab("t2"), tab("t3", { changed_at: now - 1000 })];
  const agents = [agent("t1", old), agent("t1", old - 5), agent("t2", now - 60_000), agent("t3", old)];
  const first = tabsToSettle(tabs, agents, {}, now);
  assert.deepEqual(first.settle, ["t1"], "t2 is recent; t3's own last change is recent");
  assert.deepEqual(first.done, { t1: old });
  const again = tabsToSettle([{ ...tabs[0], settled: true }, tabs[1], tabs[2]], agents, first.done, now + 1000);
  assert.deepEqual(again.settle, [], "already settled");
});

test("brought back, a tab waits for new activity before it is settled again", () => {
  const tabs = [tab("t1")];
  const done = { t1: old };
  assert.deepEqual(tabsToSettle(tabs, [agent("t1", old)], done, now + IDLE_MS).settle, [], "no news since");
  const later = old + 5000;
  const res = tabsToSettle(tabs, [agent("t1", later)], done, later + IDLE_MS + 1);
  assert.deepEqual(res.settle, ["t1"], "something happened, then 3 quiet days");
  assert.equal(res.done.t1, later);
});

test("never a tab with no agents, a working or blocked one, or one with no known activity", () => {
  const tabs = [tab("empty"), tab("busy"), tab("waits"), tab("unknown")];
  const agents = [agent("busy", old, "working"), agent("waits", old, "blocked"), agent("unknown", null)];
  assert.deepEqual(tabsToSettle(tabs, agents, {}, now).settle, []);
});

test("gone tabs leave the record; a done agent counts as quiet", () => {
  const res = tabsToSettle([tab("t1")], [agent("t1", old, "done")], { gone: 1, t1: old - 10 }, now);
  assert.deepEqual(res.settle, ["t1"]);
  assert.deepEqual(res.done, { t1: old });
});

test("activity is the newest known time", () => {
  assert.equal(lastActivity(tab("t", { changed_at: 5 }), [agent("t", 9), agent("t", null)]), 9);
  assert.equal(lastActivity(tab("t"), [agent("t", null)]), null);
});

test("settings.json sets the days, and 0 or false turns the rule off", () => {
  assert.equal(idleFrom('{"quiet_tab_days": 7}'), 7 * 24 * 60 * 60 * 1000);
  for (const text of [null, "", "{", "{}", "null", '{"quiet_tab_days": -1}', '{"quiet_tab_days": "never"}']) {
    assert.equal(idleFrom(text), IDLE_MS, `${text} keeps the 3 days`);
  }
  const tabs = [tab("t1")], agents = [agent("t1", old)];
  assert.deepEqual(tabsToSettle(tabs, agents, {}, now, idleFrom("{}")).settle, ["t1"]);
  for (const off of ['{"quiet_tab_days": 0}', '{"quiet_tab_days": false}']) {
    assert.deepEqual(tabsToSettle(tabs, agents, { t1: 5 }, now, idleFrom(off)), { settle: [], done: { t1: 5 } });
  }
});
