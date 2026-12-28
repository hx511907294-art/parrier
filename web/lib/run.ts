// Turns a run's event lines (docs/EVENTS.md) into what the run page shows.

export type Ev = {
  type: string; agent?: string; name?: string; role?: string; parent?: string; model?: string; text?: string; tool?: string;
  args?: Record<string, unknown>; call_id?: string; ok?: boolean; summary?: string; status?: string; reason?: string;
  id?: string; finding_id?: string; title?: string; severity?: string; description?: string; evidence?: string; poc?: string;
  cvss_score?: number; endpoints?: string[]; remediation?: string; from_status?: string; to_status?: string;
  surface?: string; risk_area?: string; outcome?: string; question?: string; decision?: string; scope?: string; risk?: string;
  spent_usd?: number; elapsed_ms?: number; target?: string; count?: number;
};
export type Line = { seq: number; event: Ev };

export type Entry = {
  key: string;
  kind: "message" | "thought" | "tool" | "finding" | "lead" | "decision" | "note" | "operator";
  agent: string;
  text: string;
  /** Who it is said to. A call with this is a message: a task given, or a report handed in. */
  to?: string;
  /** What became of an operator's message; unset while it waits. */
  fate?: "read" | "lost";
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
  /** What each worker was registered for, used when its call gives no task. */
  tasks: Record<string, string>;
  n: number;
};

/** Older entries are dropped from the page; the event log keeps them. */
export const KEEP = 4000;

export const emptyView = (): RunView => ({ entries: [], dropped: 0, findings: [], coverage: [], usage: {}, drafts: {}, tasks: {}, n: 0 });

const finding = (e: Ev, lead: boolean): Finding => ({
  id: e.id ?? "", title: e.title ?? "", severity: (e.severity ?? "informational").toLowerCase().replace(/^info$/, "informational"), lead,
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
  const tasks = { ...view.tasks };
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
        if (agent === "control") {
          const lost = /steer not delivered.*: (\S+)$/.exec(e.text ?? "")?.[1];
          if (lost) settle(entries, lost, "lost");
        }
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
        add({ kind: "tool", agent, text: "", tool: e.tool, args: e.args, id: e.call_id, ...spoken(e, tasks) });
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
        if (e.tool === "spawn_agents" && i >= 0) {
          const given = assigned(entries[i].args, result.result);
          Object.assign(tasks, given);
          // The spawn started these workers itself, so no call by name will say
          // their tasks. Older runs answer "registered" and do make that call.
          if (result.result.includes('"started":'))
            entries.splice(i + 1, 0, ...Object.entries(given).map(([to, text]) => ({ key: String(n++), kind: "tool" as const, agent: entries[i].agent, tool: to, to, text, ok: true, result: "" })));
        }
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
      case "operator_message":
        add({ kind: "operator", agent: "", to: agent, text: e.text ?? "" });
        break;
      case "instruction_delivered":
        for (let left = e.count ?? 1; left > 0; left--) settle(entries, agent, "read");
        break;
      case "decision_requested":
        add({ kind: "decision", agent, text: e.question || e.text || "", tool: e.tool, args: e.args, id: e.id });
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
  return { entries, dropped: view.dropped + extra, findings, coverage, usage, drafts, tasks, n };
}

/** The engine names workers after their role: recon, recon-2, … */
const worker = /^(recon|exploit|validate|report|cleanup)(-\d+)?$/;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (title: string, v: unknown) => (Array.isArray(v) && v.length ? `**${title}**\n\n${v.map((x) => `- ${x}`).join("\n")}` : "");

/** Workers do not chat: the lead calls them with a task and they finish with a report. Both are said to someone. */
function spoken(e: Ev, tasks: Record<string, string>): Pick<Entry, "text" | "to"> | undefined {
  if (worker.test(e.tool ?? "")) return { to: e.tool, text: str(e.args?.request) || tasks[e.tool!] || "Start your task." };
  if (e.tool === "agent_finish")
    return { to: "lead", text: [str(e.args?.summary), str(e.args?.findings), list("Still open", e.args?.open_items), list("Next", e.args?.final_recommendations)].filter(Boolean).join("\n\n") || "Done." };
}

/** Pairs the names a spawn returned with the tasks it was given, in order. */
function assigned(args: Record<string, unknown> | undefined, result: string): Record<string, string> {
  let specs = args?.agents;
  try {
    if (typeof specs === "string") specs = JSON.parse(specs);
  } catch {
    return {};
  }
  if (!Array.isArray(specs)) return {};
  const names = [...result.matchAll(/"([a-z]+(?:-\d+)?)"/g)].map((m) => m[1]).filter((x) => worker.test(x));
  return Object.fromEntries(names.map((name, i) => [name, str(specs[i]?.task)]));
}

/** The oldest waiting message to an agent was read. A lost one is always the newest. */
function settle(entries: Entry[], to: string, fate: "read" | "lost") {
  const waits = (x: Entry) => x.kind === "operator" && !x.fate && x.to === to;
  const i = fate === "read" ? entries.findIndex(waits) : entries.findLastIndex(waits);
  if (i >= 0) entries[i] = { ...entries[i], fate };
}

/** A name from a tool or an argument, as words: max_depth is "max depth". */
export const words = (name: string) => name.replaceAll("_", " ");

const MAIN = ["command", "cmd", "url", "request", "target", "query", "task", "path", "title", "name", "skill_name", "surface", "content", "summary", "question"];
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const main = (o: Record<string, unknown>) => MAIN.map((k) => str(o[k])).find(Boolean) ?? "";

/** One line that says what a tool call does, in words: never JSON. */
export function argLine(args?: Record<string, unknown>): string {
  if (!args) return "";
  const said = main(args);
  if (said) return typeof args.method === "string" ? `${args.method} ${said}` : said;
  // A list says its entries: the tasks given, the to-dos added.
  const entries = Object.values(args).find((v): v is unknown[] => Array.isArray(v) && v.length > 0);
  if (entries) {
    const each = entries.map((x) => (isObject(x) ? [str(x.role), main(x)].filter(Boolean).join(": ") : String(x))).filter(Boolean).join("; ");
    if (each) return str(args.action) ? `${args.action}: ${each}` : each;
  }
  return Object.entries(args)
    .filter(([, v]) => v !== "" && ["string", "number", "boolean"].includes(typeof v))
    .map(([k, v]) => `${words(k)} ${v}`)
    .join(", ");
}

/** A tool result that is a JSON object or list, also one the engine shortened. */
export function asData(text: string): { value: unknown; cut: boolean } | undefined {
  const src = text.trim();
  if (!/^(\{\s*["}]|\[\s*["{[\]\d])/.test(src)) return;
  try {
    return { value: JSON.parse(src), cut: false };
  } catch {}
  // Shortened: close what is still open, at the end of the text or else after
  // the last entry that is whole.
  const body = src.replace(/(…|\.{3})$/, "");
  const open: string[] = [];
  const whole: [number, string][] = [];
  let quoted = false;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === ",") whole.push([i, open.join("")]);
    else if (c === "{" || c === "[") {
      open.unshift(c === "{" ? "}" : "]");
      whole.push([i + 1, open.join("")]);
    } else if (c === "}" || c === "]") open.shift();
  }
  // A string cut inside a value is kept as far as it goes; a cut name is not.
  const inValue = quoted && /(:\s*|\[\s*)"(?:[^"\\]|\\.)*$/.test(body);
  const ends: [number, string][] = [...whole.reverse()];
  if (inValue || !quoted) ends.unshift([body.length, (quoted ? '"' : "") + open.join("")]);
  for (const [at, close] of ends) {
    try {
      return { value: JSON.parse(body.slice(0, at) + close), cut: true };
    } catch {}
  }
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

export type Block = { key: string; entry: Entry; steps?: undefined } | { key: string; steps: Entry[]; entry?: undefined };

/** Joins the steps between two things worth reading. A step is a tool call, or a
 * note about an agent. Messages, findings, questions and run changes stand alone.
 * Notices of the engine, the call behind a question, and starts and ends that the
 * task and the report already tell are left to the full log. */
export function blocks(entries: Entry[]): Block[] {
  const out: Block[] = [];
  for (const e of entries) {
    if (e.tool === "request_decision" && e.kind === "tool") continue;
    if (e.kind === "note" && (e.agent === "control" || e.agent === "engine" || / (started|completed)$/.test(e.text))) continue;
    const last = out.at(-1);
    const step = (e.kind === "tool" && !e.to) || (e.kind === "note" && !!e.agent);
    if (!step) out.push({ key: e.key, entry: e });
    else if (last?.steps) last.steps.push(e);
    else out.push({ key: e.key, steps: [e] });
  }
  return out;
}

/** The program or action behind a call: nmap, GET, browser open. */
export function verb(e: Entry): string {
  const command = str(e.args?.command) || str(e.args?.cmd);
  // Skips what only wraps the program: variables, sudo, a time limit.
  const word = command.split(/\s+/).find((w, i, all) => !/^(\w+=.*|sudo|env|nohup|time|timeout|-.*|\d+[smh]?)$/.test(w) || i === all.length - 1);
  if (word) return word.split("/").pop() || word;
  return str(e.args?.method) || (e.tool ?? "").replaceAll("_", " ");
}

/** What a closed block of steps says: what ran, how often, who ran it. */
export function sumUp(steps: Entry[]): { what: string; count: number; failed: number; agents: string[] } {
  const calls = steps.filter((s) => s.kind === "tool");
  const what = [...new Set(calls.map(verb))].filter(Boolean);
  return {
    what: calls.length ? what.slice(0, 4).join(", ") + (what.length > 4 ? ` and ${what.length - 4} more` : "") : steps.map((s) => s.text).join(", "),
    count: calls.length,
    failed: calls.filter((s) => s.ok === false).length,
    agents: [...new Set((calls.length ? calls : steps).map((s) => s.agent))].filter(Boolean),
  };
}

/** The last call of each agent: what it is doing now, or did last. */
export function lastCalls(entries: Entry[]): Record<string, Entry> {
  const out: Record<string, Entry> = {};
  for (const e of entries) if (e.kind === "tool") out[e.agent] = e;
  return out;
}
