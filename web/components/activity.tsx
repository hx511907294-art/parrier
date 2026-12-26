"use client";

import { Badge, Button, InputArea, Switch } from "@cloudflare/kumo";
import { ArrowDown, Brain, CaretRight, ChatText, Flag, HandPalm, PaperPlaneRight, Terminal, X, type Icon } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { api, runPath, type Run } from "@/lib/api";
import { gsap, still, useGSAP } from "@/lib/motion";
import { argLine, type Entry, type RunView } from "@/lib/run";
import { ReportText } from "./report";
import { ErrorText, Severity, useAction } from "./ui";

const PAGE = 150;

/** What the agents say and do, newest at the bottom, with a box to answer. */
export function Activity({ run, view, agent, onAgent, loading }: { run: Run; view: RunView; agent?: string; onAgent: (a?: string) => void; loading: boolean }) {
  const [shown, setShown] = useState(PAGE);
  const [thoughts, setThoughts] = useState(false);
  const [away, setAway] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const seen = useRef<number>(undefined);
  const all = view.entries.filter((e) => (!agent || e.agent === agent) && (thoughts || e.kind !== "thought"));
  const entries = all.slice(-shown);
  const drafts = Object.entries(view.drafts).filter(([a, d]) => (!agent || a === agent) && (d.text || (thoughts && d.thought)));

  // Follow the newest line unless the operator scrolled up to read.
  useLayoutEffect(() => {
    if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  });
  useEffect(() => setShown(PAGE), [agent]);

  // Only lines that arrive while the page is open slide in.
  useGSAP(
    () => {
      const before = seen.current;
      if (!loading) seen.current = view.n;
      if (before === undefined || still()) return;
      const fresh = gsap.utils.toArray<HTMLElement>("li[data-n]", box.current).filter((li) => Number(li.dataset.n) >= before);
      if (fresh.length) gsap.from(fresh.slice(-12), { opacity: 0, x: -8, duration: 0.3, stagger: 0.03, clearProps: "transform,opacity" });
    },
    { scope: box, dependencies: [view.n, loading] },
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="no-print mb-2 flex min-h-7 flex-wrap items-center justify-between gap-3">
        {agent ? (
          <Button size="xs" icon={X} onClick={() => onAgent(undefined)}>
            Only {agent}
          </Button>
        ) : (
          <span className="text-kumo-subtle">All agents</span>
        )}
        <Switch variant="neutral" size="sm" label="Show reasoning" checked={thoughts} onCheckedChange={setThoughts} />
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
            setAway(!stick.current);
          }}
          className="min-h-80 flex-1 overflow-x-hidden overflow-y-auto pr-2 max-lg:max-h-[65dvh]"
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
          {entries.length === 0 && drafts.length === 0 && (
            <p className="py-6 text-kumo-subtle">{run.state === "queued" ? "Nothing to show until it starts." : loading ? "Loading activity." : "Nothing has happened yet."}</p>
          )}
          <ol>
            {entries.map((e) => (
              <Row key={e.key} e={e} showAgent={!agent} />
            ))}
            {drafts.map(([a, d]) => (
              <Row key={"draft-" + a} showAgent={!agent} e={{ key: "", kind: d.text ? "message" : "thought", agent: a, text: d.text || d.thought, partial: true }} />
            ))}
          </ol>
        </div>
        {away && (
          <Button
            size="sm"
            icon={ArrowDown}
            className="absolute bottom-3 left-1/2 -translate-x-1/2 shadow-md"
            onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: still() ? "auto" : "smooth" })}
          >
            Latest
          </Button>
        )}
      </div>
      {run.owned && <Composer run={run} agent={agent ?? "lead"} />}
    </div>
  );
}

/** One step on the timeline: an icon on the line, the content beside it. */
function Step({ e, icon: I, tone = "text-kumo-subtle", children }: { e: Entry; icon: Icon; tone?: string; children: ReactNode }) {
  return (
    <li data-n={e.key || undefined} className="group/step relative grid grid-cols-[1.75rem_minmax(0,1fr)] gap-2">
      <span aria-hidden className="absolute top-7 bottom-0 left-3.5 w-px bg-kumo-hairline group-last/step:hidden" />
      <span className="grid h-8 place-items-center">
        <I size={16} className={tone} aria-hidden />
      </span>
      <div className="min-w-0 py-1.5">{children}</div>
    </li>
  );
}

function Row({ e, showAgent }: { e: Entry; showAgent: boolean }) {
  const [open, setOpen] = useState(false);
  if (e.kind === "note")
    return (
      <li data-n={e.key || undefined} className="py-1.5 pl-9 text-[13px] text-kumo-subtle [overflow-wrap:anywhere]">
        {e.text}
      </li>
    );
  if (e.kind === "tool") {
    const status = e.ok === false ? "failed" : e.ok ? "" : e.cut ? "cut off" : "running";
    return (
      <Step e={e} icon={Terminal} tone={e.ok === false ? "text-kumo-danger" : undefined}>
        <button aria-expanded={open} onClick={() => setOpen(!open)} className="-mx-1.5 flex w-[calc(100%+0.75rem)] items-center gap-2.5 rounded-md px-1.5 text-left font-mono text-[13px] hover:bg-kumo-tint">
          <CaretRight aria-hidden size={12} className={`shrink-0 text-kumo-subtle transition-transform ${open ? "rotate-90" : ""}`} />
          {showAgent && <span className="max-w-24 shrink-0 truncate text-kumo-subtle">{e.agent}</span>}
          <span className="shrink-0 font-medium">{e.tool}</span>
          <span className="truncate text-kumo-subtle">{argLine(e.args)}</span>
          {status && <span className={`ml-auto shrink-0 ${e.ok === false ? "text-kumo-danger" : "text-kumo-subtle"}`}>{status}</span>}
        </button>
        {open && (
          <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-kumo-recessed p-3 font-mono text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere]">
            {[e.args && JSON.stringify(e.args, null, 2), e.result].filter(Boolean).join("\n\n") || "No details."}
          </pre>
        )}
      </Step>
    );
  }
  if (e.kind === "finding" || e.kind === "lead")
    return (
      <Step e={e} icon={Flag} tone="text-kumo-brand">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-kumo-base px-4 py-3 ring ring-kumo-hairline">
          <Severity level={e.severity} />
          <span className="font-semibold [overflow-wrap:anywhere]">{e.text}</span>
          <span className="text-kumo-subtle">{e.kind === "lead" ? "Possible finding" : "Confirmed finding"}</span>
        </div>
      </Step>
    );
  if (e.kind === "decision")
    return (
      <Step e={e} icon={HandPalm} tone="text-medium">
        <p className="[overflow-wrap:anywhere]">
          <span className="font-semibold">{e.agent}</span>{" "}
          {e.tool === "request_decision" ? (
            `asked: ${e.text}`
          ) : (
            <>
              asked to use <span className="font-mono text-[13px]">{e.tool}</span>.
            </>
          )}{" "}
          {e.result ? <Badge variant="secondary">Answer: {e.result}</Badge> : e.cut ? "The run ended first." : "Waiting for an answer."}
        </p>
      </Step>
    );
  const thought = e.kind === "thought";
  return (
    <Step e={e} icon={thought ? Brain : ChatText} tone={thought ? undefined : "text-kumo-default"}>
      <p className="font-semibold">
        {e.agent}
        {thought && <span className="font-normal text-kumo-subtle"> reasoning</span>}
        {e.partial && <span className="font-normal text-kumo-subtle"> writing</span>}
      </p>
      {thought || e.partial ? (
        <p className={`max-w-[80ch] whitespace-pre-wrap [overflow-wrap:anywhere] ${thought ? "text-kumo-subtle" : ""}`}>{e.text}</p>
      ) : (
        <div className="[&_.report]:text-[14px]">
          <ReportText source={e.text} />
        </div>
      )}
    </Step>
  );
}

function Composer({ run, agent }: { run: Run; agent: string }) {
  const [text, setText] = useState("");
  const action = useAction();
  const send = () => {
    if (text.trim()) action.run(() => api("POST", runPath(run.name) + "/control", { type: "steer", agent, text: text.trim() })).then((ok) => ok && setText(""));
  };
  return (
    <form
      className="no-print grid gap-2 border-t border-kumo-hairline pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <div className="flex items-end gap-2">
        <InputArea
          aria-label={`Message to ${agent}`}
          autoResize
          minRows={1}
          maxRows={6}
          className="w-full"
          value={text}
          onValueChange={setText}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
          placeholder={`Direct ${agent}. It reads this before its next step.`}
        />
        <Button type="submit" variant="primary" icon={PaperPlaneRight} loading={action.busy} disabled={!text.trim()}>
          Send
        </Button>
      </div>
      <ErrorText>{action.error}</ErrorText>
    </form>
  );
}
