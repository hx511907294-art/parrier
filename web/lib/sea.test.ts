import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentRow, Run } from "./api.ts";
import { fins, place } from "./sea.ts";

const agent = (name: string, role: string, status = "running"): AgentRow => ({ name, role, status, calls: 0 });
const run = (o: Partial<Run>): Run => ({
  name: "r", target: "t", mode: "deep", state: "running", cost: 0, cost_known: true, findings: {}, leads: 0, agents: [], pending: [], owned: true, resumable: false, ...o,
});

test("role sets the distance and state sets the mood", () => {
  const agents = [agent("lead", "lead"), agent("recon", "recon"), agent("exploit", "exploit"), agent("validate", "validate"), agent("recon-2", "recon", "failed")];
  const f = fins(run({ agents, state: "waiting", pending: [{ id: "1", agent: "exploit", tool: "sqlmap", text: "" }] }));
  const by = Object.fromEntries(f.map((x) => [x.agent.name, x]));
  assert.ok(by.validate.radius < by.exploit.radius && by.exploit.radius < by.recon.radius);
  assert.deepEqual([by.lead.mood, by.exploit.mood, by["recon-2"].mood, by["recon-2"].failed], ["swim", "wait", "sink", true]);
  assert.ok(fins(run({ agents, state: "paused" })).slice(0, 4).every((x) => x.mood === "still"));
  assert.ok(fins(run({ agents, state: "dead" })).every((x) => x.mood === "sink"));
});

test("runs keep their distance", () => {
  const p = [0, 1, 2].map((i) => place(i, 3));
  assert.ok(p[1][0] - p[0][0] > 10.5);
  assert.deepEqual(place(0, 1), [0, 0]);
});
