import assert from "node:assert/strict";
import { test } from "node:test";
import { applyLines, argLine, emptyView, KEEP, tree, type Ev } from "./run.ts";

const lines = (...events: Ev[]) => events.map((event, seq) => ({ seq, event }));

test("a streamed answer is replaced by the full message", () => {
  let v = applyLines(emptyView(), lines({ type: "agent_message_delta", agent: "lead", text: "Look" }, { type: "agent_message_delta", agent: "lead", text: "ing" }));
  assert.equal(v.drafts.lead.text, "Looking");
  v = applyLines(v, lines({ type: "agent_message", agent: "lead", text: "Looking at /login" }));
  assert.equal(v.drafts.lead.text, "");
  assert.equal(v.entries.at(-1)?.text, "Looking at /login");
  v = applyLines(v, lines({ type: "agent_message_delta", agent: "lead", text: "x" }, { type: "agent_stream_reset", agent: "lead" }));
  assert.equal(v.drafts.lead, undefined);
});

test("results land on their own call", () => {
  const v = applyLines(emptyView(), lines(
    { type: "tool_call", agent: "recon", tool: "http", args: { url: "a" } },
    { type: "tool_call", agent: "exploit", tool: "http", args: { url: "b" }, call_id: "2" },
    { type: "tool_result", tool: "http", call_id: "2", ok: false, summary: "403" },
    { type: "tool_result", tool: "http", call_id: "1", ok: true, summary: "200" },
  ));
  assert.deepEqual(v.entries.map((e) => [e.agent, e.ok, e.result]), [["recon", true, "200"], ["exploit", false, "403"]]);
});

test("a call that asks the operator stays open until its result", () => {
  const v = applyLines(emptyView(), lines(
    { type: "tool_call", agent: "lead", tool: "request_decision" },
    { type: "tool_result", tool: "request_decision", ok: false, summary: "error: failed to invoke tool, err=interrupt signal: ID=1" },
  ));
  assert.equal(v.entries[0].ok, undefined);
  const two = applyLines(emptyView(), lines(
    { type: "tool_call", agent: "recon", tool: "exec" },
    { type: "tool_call", agent: "exploit", tool: "exec" },
    { type: "tool_result", agent: "exploit", tool: "exec", ok: true, summary: "mine" },
  ));
  assert.deepEqual(two.entries.map((e) => e.result), [undefined, "mine"]);
  // A resumed run must not hand its results to calls the first run left open.
  const again = applyLines(two, lines({ type: "agent_started", name: "lead" }, { type: "tool_call", agent: "recon", tool: "exec" }, { type: "tool_result", agent: "recon", tool: "exec", ok: true, summary: "new" }));
  assert.deepEqual(again.entries.filter((e) => e.kind === "tool").map((e) => [e.result, !!e.cut]), [[undefined, true], ["mine", false], ["new", false]]);
});

test("a lead becomes a finding or goes away", () => {
  let v = applyLines(emptyView(), lines(
    { type: "finding_lead_recorded", id: "A", title: "a", severity: "HIGH" },
    { type: "finding_lead_recorded", id: "B", title: "b", severity: "low" },
  ));
  assert.equal(v.findings.length, 2);
  v = applyLines(v, lines({ type: "finding_status_changed", finding_id: "A", to_status: "confirmed" }, { type: "finding_status_changed", finding_id: "B", to_status: "rejected" }));
  assert.deepEqual(v.findings.map((f) => [f.id, f.lead, f.severity]), [["A", false, "high"]]);
});

test("the view is capped and unknown events are ignored", () => {
  const many = Array.from({ length: KEEP + 5 }, (): Ev => ({ type: "agent_message", agent: "lead", text: "m" }));
  const v = applyLines(emptyView(), lines(...many, { type: "from_the_future" }, null as unknown as Ev));
  assert.equal(v.entries.length, KEEP);
  assert.equal(v.dropped, 5);
});

test("argLine", () => {
  assert.equal(argLine({ method: "POST", url: "http://t/" }), "POST http://t/");
  assert.equal(argLine({}), "");
  assert.equal(argLine({ n: 1 }), '{"n":1}');
});

test("agents are listed under the agent that started them", () => {
  const agents = [{ name: "lead" }, { name: "a", parent: "lead" }, { name: "b", parent: "lead" }, { name: "a1", parent: "a" }, { name: "x", parent: "gone" }, { name: "p", parent: "q" }, { name: "q", parent: "p" }];
  assert.deepEqual(tree(agents).map((t) => t.agent.name + t.depth), ["lead0", "a1", "a12", "b1", "x0", "p0", "q1"]);
});
