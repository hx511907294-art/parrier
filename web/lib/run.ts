// Turns a run's event lines (docs/EVENTS.md) into what the run page shows.

export type Ev = {
  type: string; agent?: string; name?: string; role?: string; parent?: string; model?: string; text?: string; tool?: string;
  args?: Record<string, unknown>; call_id?: string; ok?: boolean; summary?: string; status?: string; reason?: string;
  id?: string; finding_id?: string; title?: string; severity?: string; description?: string; evidence?: string; poc?: string;
  cvss_score?: number; endpoints?: string[]; remediation?: string; from_status?: string; to_status?: string;
  surface?: string; risk_area?: string; outcome?: string; question?: string; decision?: string; scope?: string; risk?: string;
  spent_usd?: number; elapsed_ms?: number; target?: string;
};
export type Line = { seq: number; event: Ev };

export type Entry = {
  key: string;
  kind: "message" | "thought" | "tool" | "finding" | "lead" | "decision" | "note";
  agent: string;
  text: string;
  tool?: string;
  args?: Record<string, unknown>;
  ok?: boolean;
  result?: string;
  severity?: string;
  id?: string;
  partial?: boolean;
  /** The run ended before this call or question got its answer. */
  cut?: boolean;
};
export type Finding = {
  id: string; title: string; severity: string; lead: boolean; agent: string; description: string; evidence: string; poc: string;
  cvss?: number; endpoints: string[]; remediation: string;
};
export type Coverage = { surface: string; risk: string; outcome: string };
export type Usage = { cost: number; elapsed: number };

export type RunView = {
  entries: Entry[];
  dropped: number;
  findings: Finding[];
  coverage: Coverage[];
  usage: Record<string, Usage>;
  /** Answers still being written, by agent. */
  drafts: Record<string, { thought: string; text: string }>;
  n: number;
};

/** Older entries are dropped from the page; the event log keeps them. */
export const KEEP = 4000;

export const emptyView = (): RunView => ({ entries: [], dropped: 0, findings: [], coverage: [], usage: {}, drafts: {}, n: 0 });

const finding = (e: Ev, lead: boolean): Finding => ({
  id: e.id ?? "", title: e.title ?? "", severity: (e.severity ?? "informational").toLowerCase(), lead,
  agent: (e as { agent_name?: string }).agent_name ?? e.agent ?? "", description: e.description ?? "", evidence: e.evidence ?? "",
  poc: e.poc ?? "", cvss: e.cvss_score, endpoints: e.endpoints ?? [], remediation: e.remediation ?? "",
});

/** Applies lines to a view and returns a new one; the given view is not changed. */
export function applyLines(view: RunView, lines: Line[]): RunView {
  if (lines.length === 0) return view;
  let entries = view.entries.slice();
  let findings = view.findings;
  let coverage = view.coverage;
  const usage = { ...view.usage };
  const drafts = { ...view.drafts };
  let n = view.n;
  const add = (e: Omit<Entry, "key">) => entries.push({ key: String(n++), ...e });
  const draft = (agent: string) => drafts[agent] ?? { thought: "", text: "" };

  for (const line of lines) {
    const e = line?.event;
    if (!e || typeof e.type !== "string") continue;
    const agent = e.agent ?? e.name ?? "";
    switch (e.type) {
      case "agent_message_delta":
        drafts[agent] = { ...draft(agent), text: draft(agent).text + (e.text ?? "") };
        break;
      case "agent_thought_delta":
        drafts[agent] = { ...draft(agent), thought: draft(agent).thought + (e.text ?? "") };
        break;
      case "agent_stream_reset":
        delete drafts[agent];
        break;
      case "agent_message":
        if (drafts[agent]) drafts[agent] = { ...draft(agent), text: "" };
        add({ kind: agent === "control" || agent === "engine" ? "note" : "message", agent, text: e.text ?? "" });
        break;
      case "agent_thought":
        if (drafts[agent]) drafts[agent] = { ...draft(agent), thought: "" };
        add({ kind: "thought", agent, text: e.text ?? "" });
        break;
      case "agent_started":
        // The lead starts once per engine: whatever a killed one left open is over.
        if (agent === "lead") entries = entries.map(cut);
        add({ kind: "note", agent, text: `${e.name} started` });
        break;
      case "agent_finished":
        delete drafts[e.name ?? ""];
        add({ kind: "note", agent, text: `${e.name} ${e.status}` });
        break;
      case "tool_call":
        add({ kind: "tool", agent, text: "", tool: e.tool, args: e.args, id: e.call_id });
        break;
      case "tool_result": {
        // A call that stops to ask the operator reports an interrupt. It is still
        // open: its real result comes after the answer.
        if (e.ok === false && e.summary?.includes("interrupt signal:")) break;
        // Results name the tool, not always the agent: match by call id when the
        // call had one, else the oldest open call of that tool.
        const open = (x: Entry) => x.kind === "tool" && x.ok === undefined && !x.cut && x.tool === e.tool && (!e.agent || x.agent === e.agent);
        let i = e.call_id ? entries.findIndex((x) => x.id === e.call_id && open(x)) : -1;
        if (i < 0) i = entries.findIndex(open);
        const result = { ok: e.ok ?? true, result: e.summary ?? "" };
        if (i >= 0) entries[i] = { ...entries[i], ...result };
        else add({ kind: "tool", agent, text: "", tool: e.tool, ...result });
        break;
      }
      case "finding_recorded":
      case "finding_lead_recorded": {
        const f = finding(e, e.type === "finding_lead_recorded");
        findings = [...findings.filter((x) => x.id !== f.id), f];
        add({ kind: f.lead ? "lead" : "finding", agent: f.agent, text: f.title, severity: f.severity, id: f.id });
        break;
      }
      case "finding_status_changed": {
        const id = e.finding_id || e.id;
        if (e.to_status === "confirmed") findings = findings.map((f) => (f.id === id ? { ...f, lead: false } : f));
        if (e.to_status === "rejected") findings = findings.filter((f) => f.id !== id);
        add({ kind: "note", agent, text: `${id}: ${(e.to_status ?? "").replace("impact:", "impact ").replaceAll("_", " ")}` });
        break;
      }
      case "coverage_recorded":
        coverage = [...coverage, { surface: e.surface ?? "", risk: e.risk_area ?? "", outcome: e.outcome ?? "" }];
        break;
      case "usage_updated":
        usage[agent] = { cost: e.spent_usd ?? 0, elapsed: e.elapsed_ms ?? 0 };
        break;
      case "decision_requested":
        add({ kind: "decision", agent, text: e.question || e.text || "", tool: e.tool, id: e.id });
        break;
      case "decision_resolved":
        entries = entries.map((x) => (x.kind === "decision" && x.id === e.id ? { ...x, result: e.decision } : x));
        break;
      case "run_status_changed":
        add({ kind: "note", agent: "", text: `Run ${(e.status ?? "").replaceAll("_", " ")}` });
        break;
      case "run_finished":
        entries = entries.map(cut);
        for (const k of Object.keys(drafts)) delete drafts[k];
        add({ kind: "note", agent: "", text: `Run finished: ${(e.status ?? "").replaceAll("_", " ")}${e.reason ? `. ${e.reason}` : ""}` });
        break;
    }
  }
  const extra = Math.max(0, entries.length - KEEP);
  if (extra) entries = entries.slice(extra);
  return { entries, dropped: view.dropped + extra, findings, coverage, usage, drafts, n };
}

/** One line that says what a tool call does. */
export function argLine(args?: Record<string, unknown>): string {
  if (!args) return "";
  for (const k of ["command", "cmd", "url", "target", "query", "task", "path", "title", "name"]) {
    const v = args[k];
    if (typeof v === "string" && v) return typeof args.method === "string" ? `${args.method} ${v}` : v;
  }
  const s = JSON.stringify(args);
  return s === "{}" ? "" : s;
}

function cut(x: Entry): Entry {
  const open = x.kind === "tool" ? x.ok === undefined : x.kind === "decision" && !x.result;
  return open ? { ...x, cut: true } : x;
}

/** Agents in reading order, each one after the agent that started it. */
export function tree<A extends { name: string; parent?: string }>(agents: A[]): { agent: A; depth: number }[] {
  const names = new Set(agents.map((a) => a.name));
  const out: { agent: A; depth: number }[] = [];
  const seen = new Set<string>();
  const visit = (a: A, depth: number) => {
    if (seen.has(a.name)) return;
    seen.add(a.name);
    out.push({ agent: a, depth });
    for (const b of agents) if (b.parent === a.name) visit(b, depth + 1);
  };
  for (const a of agents) if (!a.parent || !names.has(a.parent)) visit(a, 0);
  for (const a of agents) visit(a, 0); // a loop of parents still gets shown
  return out;
}
