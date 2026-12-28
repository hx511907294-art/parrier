"use client";

import { Badge, Button, Input, LayerCard, Select, Switch, Tabs } from "@cloudflare/kumo";
import {
  ArrowDown, ArrowUp, Binoculars, BookOpen, Browser, CaretRight, FileText, Flag, Globe, HandPalm, Hourglass, ListChecks,
  MagnifyingGlass, TerminalWindow, UsersThree, Wrench, X,
} from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api, isLive, runPath, type Run } from "@/lib/api";
import { gsap, still, useGSAP } from "@/lib/motion";
import { argLine, asData, blocks, sumUp, words as asWords, type Block, type Entry, type RunView } from "@/lib/run";
import { Fields } from "./fields";
import { Figure } from "./figure";
import { ReportText } from "./report";
import { CopyButton, ErrorText, Severity, useAction } from "./ui";

const PAGE = 120;
const TAIL = 3; // calls of the newest block that stay in sight
const speaks = (e?: Entry) => !!e && (e.kind === "message" || (e.kind === "tool" && !!e.to));

/** The conversation between the operator and the agents, newest at the bottom. Their work is folded between the messages. */
export function Activity({ run, view, agent, onAgent, onFinding, loading }: { run: Run; view: RunView; agent?: string; onAgent: (a?: string) => void; onFinding: (id: string) => void; loading: boolean }) {
  const [shown, setShown] = useState(PAGE);
  const [log, setLog] = useState(false);
  const [find, setFind] = useState("");
  const [left, setLeft] = useState<number>(); // where the log was when the operator scrolled up
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const seen = useRef<number>(undefined);

  const words = find.trim().toLowerCase();
  const has = (e: Entry) => [e.agent, e.to, e.text, e.tool, e.args && JSON.stringify(e.args), e.result].some((s) => s?.toLowerCase().includes(words));
  const mine = (a?: string) => !agent || a === agent;
  const kept = view.entries.filter((e) => (mine(e.agent) || mine(e.to)) && (log || e.kind !== "thought") && (!words || has(e)));
  const all: Block[] = log || words ? kept.map((entry) => ({ key: entry.key, entry })) : blocks(kept);
  const list = all.slice(-shown);
  const drafts = words ? [] : Object.entries(view.drafts).filter(([a, d]) => mine(a) && (d.text || (log && d.thought)));
  const unread = left === undefined ? 0 : view.entries.filter((e) => Number(e.key) >= left && (speaks(e) || e.kind === "finding" || e.kind === "decision") && (mine(e.agent) || mine(e.to))).length;

  // Follow the newest line unless the operator scrolled up to read.
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  });
  useEffect(() => {
    setShown(PAGE);
    stick.current = true;
    setLeft(undefined);
  }, [agent, log, words]);

  // Only lines that arrive while the page is open slide in.
  useGSAP(
    () => {
      const before = seen.current;
      if (!loading) seen.current = view.n;
      if (before === undefined || still()) return;
      const fresh = gsap.utils.toArray<HTMLElement>("li[data-n]", box.current).filter((li) => Number(li.dataset.n) >= before);
      if (fresh.length) gsap.from(fresh.slice(-12), { opacity: 0, y: 8, duration: 0.3, stagger: 0.03, clearProps: "transform,opacity" });
    },
    { scope: box, dependencies: [view.n, loading] },
  );

  // Who spoke last, so that one agent's messages in a row carry its name once.
  let voice = "";
  const rows = list.map((b, i) => {
    if (b.steps) {
      const sum = sumUp(b.steps);
      if (sum.agents.some((a) => a !== voice)) voice = "";
      return <Steps key={b.key} id={b.key} steps={b.steps} showAgent={!agent} tail={isLive(run) && i === list.length - 1} />;
    }
    const who = speaks(b.entry) ? `${b.entry.agent}${b.entry.to ? " " + b.entry.to : ""}` : "";
    const again = !!who && who === voice;
    voice = who;
    return <Row key={b.key} e={b.entry} again={again} onFinding={onFinding} />;
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="no-print mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Tabs size="sm" variant="segmented" value={log ? "log" : "chat"} onValueChange={(v) => setLog(v === "log")} tabs={[{ value: "chat", label: "Chat" }, { value: "log", label: "Full log" }]} />
        {agent && (
          <Button size="sm" icon={X} onClick={() => onAgent(undefined)}>
            Only {agent}
          </Button>
        )}
        <div className="relative ml-auto w-56 max-sm:w-full">
          <MagnifyingGlass aria-hidden size={14} className="absolute top-1/2 left-2.5 z-1 -translate-y-1/2 text-kumo-subtle" />
          <Input size="sm" type="search" aria-label="Find in the activity" placeholder="Find" className="w-full pl-8!" value={find} onChange={(e) => setFind(e.target.value)} />
        </div>
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          ref={box}
          tabIndex={0}
          role="log"
          aria-live="off"
          aria-label={agent ? `Activity of ${agent}` : "Activity"}
          onScroll={(e) => {
            const el = e.currentTarget;
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
            setLeft((l) => (stick.current ? undefined : (l ?? view.n)));
          }}
          className="relative min-h-80 flex-1 overflow-x-hidden overflow-y-auto pr-3 pb-3 max-lg:max-h-[65dvh]"
        >
          {all.length > shown ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                stick.current = false;
                setShown(shown + PAGE * 2);
              }}
            >
              Show earlier activity
            </Button>
          ) : (
            view.dropped > 0 && <p className="py-2 text-[13px] text-kumo-subtle">Older activity is in the run&apos;s event log.</p>
          )}
          {list.length === 0 && drafts.length === 0 && (
            <p className="py-6 text-kumo-subtle">{words ? `Nothing here has "${find.trim()}".` : run.state === "queued" ? "Nothing to show until it starts." : loading ? "Loading activity." : "Nothing has happened yet."}</p>
          )}
          <ol className="grid grid-cols-[minmax(0,1fr)]">
            {rows}
            {drafts.map(([a, d]) => (
              <Row key={"draft-" + a} e={{ key: "", kind: d.text ? "message" : "thought", agent: a, text: d.text || d.thought, partial: true }} />
            ))}
          </ol>
        </div>
        {left !== undefined && (
          <Button size="sm" icon={ArrowDown} className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-md" onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: still() ? "auto" : "smooth" })}>
            {unread ? `${unread} new` : "Latest"}
          </Button>
        )}
      </div>
      {run.owned && <Composer run={run} agent={agent} />}
    </div>
  );
}

/** Something an agent said: its figure, its name once, the text. */
function Said({ id, agent, to, again, about, copy, children }: { id: string; agent: string; to?: string; again?: boolean; about?: ReactNode; copy?: string; children: ReactNode }) {
  return (
    <li data-n={id || undefined} className={`group/said grid grid-cols-[1.75rem_minmax(0,1fr)] gap-x-3 ${again ? "pt-1" : "pt-5 first:pt-1"}`}>
      {again ? <span /> : <Figure agent={agent} />}
      <div className="relative min-w-0">
        {!again && (
          <p className="mb-0.5 flex min-h-7 flex-wrap items-center gap-x-2">
            <span className="font-semibold">{agent}</span>
            {to && (
              <span className="flex items-center gap-1.5 text-kumo-subtle">
                to <Figure agent={to} className="size-4" /> {to}
              </span>
            )}
            {about && <span className="text-[13px] text-kumo-subtle">{about}</span>}
          </p>
        )}
        {children}
        {copy && <CopyButton text={copy} className="absolute top-0 right-0 bg-kumo-canvas opacity-0 group-hover/said:opacity-100 focus-visible:opacity-100" />}
      </div>
    </li>
  );
}

/** A block of work on one line. The newest one also shows its last calls while the run goes on. */
function Steps({ id, steps, showAgent, tail }: { id: string; steps: Entry[]; showAgent: boolean; tail: boolean }) {
  const [open, setOpen] = useState(false);
  const { what, count, failed, agents } = sumUp(steps);
  const rest = open ? steps : tail ? steps.filter((s) => s.kind === "tool").slice(-TAIL) : [];
  if (!count) return <Aside id={id}>{what}</Aside>;
  return (
    <li data-n={id} className="mt-2 ml-10 min-w-0">
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="-ml-2 flex min-h-8 max-w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] text-kumo-subtle hover:bg-kumo-tint">
        {showAgent && (
          <span title={agents.join(", ")} className="flex shrink-0 items-center gap-1">
            {agents.slice(0, 4).map((a) => (
              <Figure key={a} agent={a} className="size-4" />
            ))}
            <span className="sr-only">{agents.join(", ")}</span>
          </span>
        )}
        <span className="truncate font-mono">{what}</span>
        <span className="shrink-0">{count === 1 ? "1 step" : `${count} steps`}</span>
        {failed > 0 && <span className="shrink-0 text-kumo-danger">{failed} failed</span>}
        <CaretRight aria-hidden size={12} className={`shrink-0 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {rest.length > 0 && (
        <ul className="grid grid-cols-[minmax(0,1fr)] border-l border-kumo-line pl-3">
          {rest.map((s) => (
            <li key={s.key} className="min-w-0">
              {s.kind === "tool" ? <Call e={s} showAgent={showAgent} /> : <p className="py-0.5 pl-1.5 text-[13px] text-kumo-subtle">{s.text}</p>}
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const toolIcons: [RegExp, typeof Wrench][] = [
  [/^exec_command$/, TerminalWindow],
  [/^recon|search$/, Binoculars],
  [/^(http|proxy|caido)/, Globe],
  [/^browser/, Browser],
  [/file/, FileText],
  [/^(todo|shared_state|list_)/, ListChecks],
  [/agent/, UsersThree],
  [/^wait/, Hourglass],
  [/^(record|confirm|drop|pursue|finish|report)/, Flag],
  [/skill/, BookOpen],
];
const toolIcon = (tool = "") => toolIcons.find(([re]) => re.test(tool))?.[1] ?? Wrench;

function Call({ e, showAgent }: { e: Entry; showAgent: boolean }) {
  const [open, setOpen] = useState(false);
  const status = e.ok === false ? "failed" : e.ok ? "" : e.cut ? "cut off" : "running";
  const said = argLine(e.args);
  const Icon = toolIcon(e.tool);
  const data = open && e.result ? asData(e.result) : undefined;
  const input = e.args && Object.entries(e.args).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v, null, 2)}`).join("\n");
  return (
    <>
      <button aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-8 w-full items-center gap-2.5 rounded-md px-1.5 text-left text-[13px] hover:bg-kumo-tint">
        {showAgent && (
          <span title={e.agent} className="shrink-0">
            <Figure agent={e.agent} className="size-4" />
            <span className="sr-only">{e.agent}</span>
          </span>
        )}
        {/* A command speaks for itself: its icon is enough. */}
        {e.tool === "exec_command" ? (
          <Icon aria-label="Command" size={14} className="shrink-0 text-kumo-subtle" />
        ) : (
          <Badge variant="secondary" className="shrink-0 gap-1">
            <Icon aria-hidden size={12} /> {asWords(e.tool ?? "")}
          </Badge>
        )}
        <span className="min-w-0 truncate font-mono">{said}</span>
        {status && (
          <Badge appearance="dot" variant={status === "failed" ? "error" : status === "running" ? "success" : "neutral"} className={`ml-auto shrink-0 ${status === "running" ? "motion-safe:animate-pulse" : ""}`}>
            {status}
          </Badge>
        )}
      </button>
      {open && (
        <div className="my-1.5 grid gap-3 text-[13px]">
          {input && (
            <Output name="Input" about={`${e.agent} used ${e.tool}`} text={input}>
              <Fields data={e.args} />
            </Output>
          )}
          {e.result && (
            <Output name="Result" about={data?.cut ? "shortened in the event log" : undefined} text={e.result}>
              {data ? <Fields data={data.value} /> : <pre className="font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{e.result}</pre>}
            </Output>
          )}
        </div>
      )}
    </>
  );
}

/** What went into or came out of a call. Copying gives the text as it was. */
const Output = ({ name, about, text, children }: { name: string; about?: string; text: string; children: ReactNode }) => (
  <LayerCard className="min-w-0">
    <LayerCard.Secondary className="my-0! flex items-center gap-2 py-1.5!">
      <span className="font-medium text-kumo-default">{name}</span>
      {about && <span className="min-w-0 truncate text-[12px]">{about}</span>}
      <CopyButton text={text} className="ml-auto" />
    </LayerCard.Secondary>
    <LayerCard.Primary className="min-w-0 px-3! py-2.5!">
      <div className="max-h-96 min-w-0 overflow-auto">{children}</div>
    </LayerCard.Primary>
  </LayerCard>
);

/** Something that happened, not said by anyone. */
const Aside = ({ id, children }: { id: string; children: ReactNode }) => (
  <li data-n={id || undefined} className="mt-3 ml-10 text-[13px] text-kumo-subtle [overflow-wrap:anywhere] first-letter:uppercase">
    {children}
  </li>
);

const answers: Record<string, string> = { approve: "Approved", deny: "Denied" };
const fates = { read: "Read", lost: "Not delivered: it is no longer running" };

function Row({ e, again, onFinding }: { e: Entry; again?: boolean; onFinding?: (id: string) => void }) {
  if (e.kind === "note") return <Aside id={e.key}>{e.text}</Aside>;
  if (e.kind === "operator")
    return (
      <li data-n={e.key} className="grid justify-items-end gap-1 pt-5 pl-10">
        <p className="text-[13px] text-kumo-subtle">You to {e.to}</p>
        <p className="max-w-[65ch] rounded-lg bg-kumo-tint px-4 py-2.5 whitespace-pre-wrap ring ring-kumo-hairline [overflow-wrap:anywhere]">{e.text}</p>
        <p className={`text-[13px] ${e.fate === "lost" ? "text-kumo-danger" : "text-kumo-subtle"}`}>{e.fate ? fates[e.fate] : "Waiting to be read"}</p>
      </li>
    );
  if (e.kind === "tool" && !e.to)
    return (
      <li data-n={e.key} className="mt-0.5 ml-10 min-w-0">
        <Call e={e} showAgent />
      </li>
    );
  if (e.kind === "finding" || e.kind === "lead")
    return (
      <Said id={e.key} agent={e.agent || "lead"} about={e.kind === "lead" ? "suspects a problem" : "confirmed a finding"}>
        <button onClick={() => e.id && onFinding?.(e.id)} className="flex w-full max-w-[65ch] items-center gap-4 rounded-lg bg-kumo-base px-4 py-3 text-left ring ring-kumo-hairline hover:bg-kumo-tint">
          <span className="grid min-w-0 flex-1 justify-items-start gap-1">
            <span className="font-semibold [overflow-wrap:anywhere]">{e.text}</span>
            <Severity level={e.severity} />
          </span>
          <CaretRight aria-hidden className="shrink-0 text-kumo-subtle" />
        </button>
      </Said>
    );
  if (e.kind === "decision") {
    const question = e.tool === "request_decision";
    return (
      <Said id={e.key} agent={e.agent || "lead"} about={question ? "asks you" : `asks to use ${e.tool}`}>
        <div className="grid max-w-[65ch] justify-items-start gap-2">
          {question ? <p>{e.text}</p> : argLine(e.args) && <pre className="w-full rounded-lg bg-kumo-recessed px-3 py-2 font-mono text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere]">{argLine(e.args)}</pre>}
          {e.result ? (
            <Badge variant="secondary">{answers[e.result] ?? e.result}</Badge>
          ) : (
            <p className={`flex items-center gap-1.5 ${e.cut ? "text-kumo-subtle" : "text-medium"}`}>
              {!e.cut && <HandPalm aria-hidden size={16} />}
              {e.cut ? "The run ended before an answer." : "Waiting for you"}
            </p>
          )}
        </div>
      </Said>
    );
  }
  const thought = e.kind === "thought";
  return (
    <Said id={e.key} agent={e.agent} to={e.to} again={again} about={e.partial ? (thought ? "is thinking" : "is writing") : thought ? "reasoning" : undefined} copy={e.partial ? undefined : e.text}>
      {thought || e.partial ? (
        <p className={`max-w-[75ch] whitespace-pre-wrap [overflow-wrap:anywhere] ${thought ? "text-kumo-subtle" : ""}`}>{e.text}</p>
      ) : (
        <div className="max-w-[75ch] [&_.report]:text-[14px]">
          <ReportText source={e.text} />
        </div>
      )}
    </Said>
  );
}

/** What was typed and not sent, by run: opening another tab must not lose it. */
const unsent = new Map<string, string>();

function Composer({ run, agent }: { run: Run; agent?: string }) {
  const [text, setText] = useState(unsent.get(run.name) ?? "");
  const [picked, setPicked] = useState(agent ?? "lead");
  const [interrupt, setInterrupt] = useState(false);
  const action = useAction();
  const names = ["lead", ...run.agents.filter((a) => a.name !== "lead" && a.status === "running").map((a) => a.name)];
  const to = names.includes(picked) ? picked : "lead";
  useEffect(() => setPicked(agent ?? "lead"), [agent]);

  const write = (t: string) => {
    setText(t);
    unsent.set(run.name, t);
  };
  const send = () => {
    if (!text.trim() || action.busy) return;
    action
      .run(() => api("POST", runPath(run.name) + "/control", { type: "steer", agent: to, text: text.trim(), interrupt }))
      .then((ok) => {
        if (!ok) return;
        write("");
        setInterrupt(false);
      });
  };
  return (
    <form
      className="no-print mt-2 mb-1"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="rounded-lg bg-kumo-base ring ring-kumo-line focus-within:ring-2 focus-within:ring-kumo-brand">
        <textarea
          aria-label={`Message to ${to}`}
          rows={2}
          value={text}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={run.state === "paused" ? `Tell ${to} what to do when the run resumes` : `Tell ${to} what to do next`}
          className="block field-sizing-content max-h-48 w-full resize-none bg-transparent px-4 pt-3 outline-none placeholder:text-kumo-placeholder"
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 p-2">
          <Select
            size="sm"
            aria-label="Send to"
            className="min-w-36"
            value={to}
            onValueChange={(v) => setPicked(String(v))}
            renderValue={(v) => (
              <span className="flex items-center gap-2">
                <Figure agent={String(v)} className="size-4" /> {String(v)}
              </span>
            )}
          >
            {names.map((n) => (
              <Select.Option key={n} value={n}>
                <span className="flex items-center gap-2">
                  <Figure agent={n} className="size-4" /> {n}
                </span>
              </Select.Option>
            ))}
          </Select>
          <span title={`Otherwise ${to} reads it before its next step`}>
            <Switch variant="neutral" size="sm" label="Interrupt" checked={interrupt} onCheckedChange={setInterrupt} />
          </span>
          <Button type="submit" size="sm" variant="primary" icon={ArrowUp} loading={action.busy} disabled={!text.trim()} className="ml-auto">
            Send
          </Button>
        </div>
      </div>
      <ErrorText>{action.error}</ErrorText>
    </form>
  );
}
