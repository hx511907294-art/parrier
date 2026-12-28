import assert from "node:assert/strict";
import { test } from "node:test";
import { severityRank } from "./api.ts";
import { applyLines, argLine, asData, blocks, emptyView, KEEP, lastCalls, sumUp, tree, verb, type Ev } from "./run.ts";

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

test("severities sort worst first, unknown last", () => {
  assert.deepEqual(["odd", "low", "informational", "critical"].toSorted((a, b) => severityRank(a) - severityRank(b)), ["critical", "low", "informational", "odd"]);
  assert.equal(applyLines(emptyView(), lines({ type: "finding_recorded", id: "A", severity: "Info" })).findings[0].severity, "informational");
});

test("argLine", () => {
  assert.equal(argLine({ method: "POST", url: "http://t/" }), "POST http://t/");
  assert.equal(argLine({}), "");
  assert.equal(argLine({ n: 1 }), "n 1");
});

test("agents are listed under the agent that started them", () => {
  const agents = [{ name: "lead" }, { name: "a", parent: "lead" }, { name: "b", parent: "lead" }, { name: "a1", parent: "a" }, { name: "x", parent: "gone" }, { name: "p", parent: "q" }, { name: "q", parent: "p" }];
  assert.deepEqual(tree(agents).map((t) => t.agent.name + t.depth), ["lead0", "a1", "a12", "b1", "x0", "p0", "q1"]);
});

test("steps between messages are joined", () => {
  const { entries } = applyLines(emptyView(), lines(
    { type: "run_status_changed", status: "live" },
    { type: "agent_started", name: "recon" },
    { type: "tool_call", agent: "recon", tool: "http", call_id: "1" },
    { type: "tool_result", tool: "http", call_id: "1", ok: false },
    { type: "tool_call", agent: "exploit", tool: "exec", args: { command: "id" } },
    { type: "agent_message", agent: "recon", text: "done" },
    { type: "agent_finished", name: "recon", status: "completed" },
    { type: "agent_finished", name: "exploit", status: "failed" },
  ));
  const b = blocks(entries);
  assert.deepEqual(b.map((x) => x.steps?.length ?? x.entry?.kind), ["note", 2, "message", 1]);
  assert.deepEqual(sumUp(b[1].steps!), { what: "http, id", count: 2, failed: 1, agents: ["recon", "exploit"] });
  assert.equal(sumUp(b[3].steps!).what, "exploit failed");
  assert.equal(argLine(lastCalls(entries).exploit.args), "id");
});

test("a spawn that starts workers says their tasks to them", () => {
  const { entries } = applyLines(emptyView(), lines(
    { type: "tool_call", agent: "lead", tool: "spawn_agents", args: { agents: [{ role: "recon", task: "Map it" }, { role: "recon", task: "Read the scripts" }] } },
    // A started worker can act before the spawn's own result arrives.
    { type: "tool_call", agent: "recon", tool: "http_request", args: { url: "https://t.example" } },
    { type: "tool_result", tool: "spawn_agents", ok: true, summary: '{"started":["recon","recon-2"],"next":"Collect results."}' },
  ));
  assert.deepEqual(entries.slice(1, 3).map((e) => [e.agent, e.to, e.text]), [["lead", "recon", "Map it"], ["lead", "recon-2", "Read the scripts"]]);
});

test("tasks and reports of workers are said to someone", () => {
  const { entries } = applyLines(emptyView(), lines(
    { type: "tool_call", agent: "lead", tool: "spawn_agents", args: { agents: [{ role: "recon", task: "Map it" }, { role: "recon", task: "Read the scripts" }] } },
    { type: "tool_result", tool: "spawn_agents", ok: true, summary: '{"registered":["recon","recon-2"]}' },
    { type: "tool_call", agent: "lead", tool: "recon-2", args: {} },
    { type: "tool_result", tool: "recon-2", ok: true, summary: "worker recon-2 started" },
    { type: "tool_call", agent: "recon-2", tool: "agent_finish", args: { summary: "Two hosts", open_items: ["/admin"] } },
  ));
  assert.deepEqual(entries.slice(1).map((e) => [e.agent, e.to, e.text]), [["lead", "recon-2", "Read the scripts"], ["recon-2", "lead", "Two hosts\n\n**Still open**\n\n- /admin"]]);
  assert.equal(blocks(entries).length, 3);
});

test("the operator's messages show whether they were read", () => {
  const { entries } = applyLines(emptyView(), lines(
    { type: "operator_message", agent: "lead", text: "a" },
    { type: "operator_message", agent: "lead", text: "b" },
    { type: "operator_message", agent: "recon", text: "c" },
    { type: "agent_message", agent: "control", text: "worker steer not delivered (not running): recon" },
    { type: "instruction_delivered", agent: "lead", count: 1 },
  ));
  assert.deepEqual(entries.filter((e) => e.kind === "operator").map((e) => [e.text, e.fate]), [["a", "read"], ["b", undefined], ["c", "lost"]]);
  assert.equal(blocks(entries).length, 3);
});

test("verb names the program", () => {
  const v = (args: Record<string, unknown>, tool = "exec_command") => verb({ key: "", kind: "tool", agent: "", text: "", tool, args });
  assert.deepEqual([v({ command: "TOKEN=x sudo timeout 30 /usr/bin/nmap -sV h" }), v({ method: "GET", url: "/" }, "http_request"), v({}, "browser_open")], ["nmap", "GET", "browser open"]);
});

test("a call's line reads as words, never as JSON", () => {
  assert.equal(argLine({ action: "add", items: [{ content: "Crawl the site", status: "pending" }, { content: "Test login" }] }), "add: Crawl the site; Test login");
  assert.equal(argLine({ agents: [{ role: "recon", task: "Map it" }, { role: "exploit", task: "Try it" }] }), "recon: Map it; exploit: Try it");
  assert.equal(argLine({ skill_name: "xss" }), "xss");
  assert.equal(argLine({ max_depth: 3, all: true }), "max depth 3, all true");
  assert.equal(argLine({ method: "GET", url: "http://t.test" }), "GET http://t.test");
  assert.equal(argLine({}), "");
});

test("a result that is JSON is read as data, also when it was shortened", () => {
  assert.deepEqual(asData('{"status": 404, "success": false}'), { value: { status: 404, success: false }, cut: false });
  assert.deepEqual(asData('{"endpoints": [{"path": "/"}, {"path": "/adm…'), { value: { endpoints: [{ path: "/" }, { path: "/adm" }] }, cut: true });
  assert.deepEqual(asData('{"status": 200, "succ'), { value: { status: 200 }, cut: true });
  assert.deepEqual(asData('{"a": 1, "b": tr'), { value: { a: 1 }, cut: true });
  assert.deepEqual(asData('["x", "y\\'), { value: ["x"], cut: true });
});

test("plain text and short answers are left as text", () => {
  for (const text of ["HTTP/1.1 200 OK", "added todo-1", "200", '"quoted"', "[RUN STATE] 2 agents", "{ cd /tmp; ls; }", ""]) assert.equal(asData(text), undefined, text);
});
