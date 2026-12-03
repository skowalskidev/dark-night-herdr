import assert from "node:assert/strict";
import test from "node:test";
import { countMachines, machineOf } from "./counts.js";

const local = { address: "t1" };
const remote = { address: "build/t2" };

test("empty section has no badges", () => {
  assert.deepEqual(countMachines([]), { local: 0, remote: 0 });
});
test("bare terminal addresses count locally", () => {
  assert.deepEqual(countMachines([local, {address: "t3"}]), { local: 2, remote: 0 });
});
test("qualified addresses from different hosts share the cloud count", () => {
  assert.deepEqual(countMachines([remote, {address: "test/t3"}]), { local: 0, remote: 2 });
});
test("mixed section members conserve the section total", () => {
  assert.deepEqual(countMachines([local, remote, {address: "t3"}]), { local: 2, remote: 1 });
});
test("explicit remote machine takes precedence over a bare address", () => {
  assert.equal(machineOf({ address: "t7", machine: "build" }), "build");
});
test("explicit local machine takes precedence over a qualified address", () => {
  assert.equal(machineOf({ address: "build/t7", machine: null }), null);
});
test("addresses supply machine identity when metadata is absent", () => {
  assert.equal(machineOf({ address: "build-east/t7", machine: undefined }), "build-east");
});
test("folded descendant population excludes its parent and includes nested workers", () => {
  const descendants = [{ t: { ...remote, parent: "t1" } }, { t: { address: "t3", parent: "build/t2" } }];
  assert.deepEqual(countMachines(descendants.map(row => row.t)), { local: 1, remote: 1 });
});
test("section members do not expand their child trees", () => {
  assert.deepEqual(countMachines([{ ...local, children: [remote] }]), { local: 1, remote: 0 });
});
