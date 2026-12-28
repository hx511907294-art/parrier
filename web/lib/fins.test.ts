import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentRow, Run } from "./api.ts";
import { agentFins, runFins, shapes } from "./fins.ts";

const agent = (name: string, status = "running", parent?: string): AgentRow => ({ name, role: name, status, calls: 2, parent });
const run = (o: Partial<Run>): Run => ({
  name: "r", target: "https://t.test", mode: "deep", state: "running", cost: 0, cost_known: true, findings: {}, leads: 0, agents: [], pending: [], owned: true, resumable: false, ...o,
});

test("only agents at work have a fin, and the one that asks waits", () => {
  const agents = [agent("lead"), agent("recon", "completed", "lead"), agent("exploit", "running", "lead")];
  const r = run({ agents, state: "waiting", pending: [{ id: "1", agent: "exploit", tool: "sqlmap", text: "" }] });
  assert.deepEqual(agentFins(r).map((f) => [f.id, f.mood]), [["lead", "swim"], ["exploit", "wait"]]);
  assert.ok(agentFins(run({ agents, state: "paused" })).every((f) => f.mood === "still"));
  assert.deepEqual(runFins([r]), [{ id: "r", label: "t.test", kind: "lead", nth: 1, calls: 6, mood: "wait" }]);
});

test("each role has its shape, and agents of one role are told apart", () => {
  const f = agentFins(run({ agents: [{ ...agent("recon"), role: "recon" }, { ...agent("recon-2"), role: "recon" }, { ...agent("x"), role: "new" }] }));
  assert.deepEqual(f.map((x) => [x.kind, x.nth]), [["recon", 1], ["recon", 2], ["lead", 1]]);
  for (const s of Object.values(shapes)) assert.ok(s.some(([, y]) => y === 0) && s.every(([x, y]) => Math.abs(x) <= 6 && y < 11));
});
