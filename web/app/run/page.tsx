"use client";

import { Badge, Breadcrumbs, Button, Empty, LinkButton, Meter, Tabs } from "@cloudflare/kumo";
import { Binoculars, Pause, Play, Stop } from "@phosphor-icons/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Activity } from "@/components/activity";
import { Agents } from "@/components/agents";
import { Count } from "@/components/count";
import { CoverageList, FindingRail, Findings } from "@/components/findings";
import { PendingCard } from "@/components/pending";
import { Report } from "@/components/report";
import { Todos, useTodos } from "@/components/todos";
import { useLive } from "@/components/shell";
import { ConfirmButton, duration, ErrorText, money, Severity, Skeleton, StateLabel, useAction } from "@/components/ui";
import { api, ApiError, errorText, isLive, runPath, severities, type Run } from "@/lib/api";
import { gsap, still, useGSAP, useReveal } from "@/lib/motion";
import { applyLines, emptyView, type Line, type RunView } from "@/lib/run";

export default function Page() {
  return (
    <Suspense>
      <ByName />
    </Suspense>
  );
}

function ByName() {
  const name = useSearchParams().get("name") ?? "";
  const { runs } = useLive();
  if (!runs) return <Skeleton className="m-4 h-40 md:m-8" />;
  const run = runs.find((r) => r.name === name);
  if (!run)
    return (
      <div className="p-4 md:p-8">
        <Empty
          icon={<Binoculars size={40} className="text-kumo-subtle" />}
          title="This run does not exist"
          description="It may have been deleted from the runs folder."
          contents={<LinkButton variant="secondary" href="/">All runs</LinkButton>}
        />
      </div>
    );
  return <RunPage key={name} run={run} />;
}

/** Follows the event log by byte offset. The server holds each request until there is news. */
function useEvents(name: string) {
  const [view, setView] = useState<RunView>(emptyView);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    const stop = new AbortController();
    (async () => {
      let offset = 0;
      let current = emptyView();
      while (!stop.signal.aborted) {
        try {
          const page = await api<{ lines: Line[]; next: number; reset: boolean }>("GET", `${runPath(name)}/events?offset=${offset}`, undefined, stop.signal);
          if (page.reset) current = emptyView();
          offset = page.next;
          current = applyLines(current, page.lines);
          setView(current);
          setError("");
          setLoading(false);
        } catch (e) {
          if (stop.signal.aborted || (e instanceof ApiError && e.status === 401)) return;
          setError(errorText(e));
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
    })();
    return () => stop.abort();
  }, [name]);
  return { view, loading, error };
}

const tabs = ["Activity", "To-do", "Findings", "Coverage", "Report"] as const;
type Tab = (typeof tabs)[number];

function RunPage({ run }: { run: Run }) {
  const { view, loading, error } = useEvents(run.name);
  const live = isLive(run);
  const [picked, setTab] = useState<Tab>();
  const tab = picked ?? (run.state === "finished" ? "Report" : "Activity");
  const [agent, setAgent] = useState<string>();
  const [finding, setFinding] = useState<string>();
  const page = useReveal<HTMLDivElement>();
  const panel = useRef<HTMLDivElement>(null);
  const todos = useTodos(run.name, view);
  const counts: Partial<Record<Tab, number>> = { "To-do": todos.reduce((n, l) => n + l.items.filter((i) => i.status !== "done").length, 0), Findings: view.findings.length, Coverage: view.coverage.length };
  const openFinding = (id: string) => {
    setFinding(id);
    setTab("Findings");
  };

  useGSAP(
    () => {
      if (picked && !still()) gsap.from(panel.current, { opacity: 0, y: 8, duration: 0.25, clearProps: "transform,opacity" });
    },
    { dependencies: [picked] },
  );

  return (
    <div ref={page} className="lg:grid lg:h-[100dvh] lg:grid-rows-[auto_minmax(0,1fr)]">
      <div>
        <Header run={run} />
        {run.pending.length > 0 && (
          <div className="grid gap-3 border-b border-kumo-hairline px-4 py-4 md:px-6 lg:max-h-[45dvh] lg:overflow-y-auto">
            {run.pending.map((p) => (
              <PendingCard key={p.id} run={run} item={p} wide />
            ))}
          </div>
        )}
      </div>
      <div className={live ? "lg:grid lg:min-h-0 lg:grid-cols-[17rem_minmax(0,1fr)] 2xl:grid-cols-[17rem_minmax(0,1fr)_20rem]" : "contents"}>
        {live && (
          <div data-reveal className="grid min-w-0 content-start gap-5 border-kumo-hairline p-2 max-lg:border-b lg:min-h-0 lg:overflow-y-auto lg:border-r lg:p-3">
            <Agents run={run} view={view} selected={agent} onSelect={setAgent} />
            <FindingRail className="max-lg:hidden 2xl:hidden" items={view.findings} onOpen={openFinding} />
          </div>
        )}
        <section data-reveal className="flex min-w-0 flex-col px-4 py-3 md:px-6 lg:min-h-0">
          <Tabs
            variant="underline"
            className="no-print mb-4 shrink-0"
            value={tab}
            onValueChange={(t) => setTab(t as Tab)}
            tabs={tabs.map((t) => ({
              value: t,
              label: (
                <>
                  {t}
                  {counts[t] ? <span className="ml-1.5 font-mono text-[13px] text-kumo-subtle">{counts[t]}</span> : null}
                </>
              ),
            }))}
          />
          <ErrorText>{error}</ErrorText>
          <div ref={panel} role="tabpanel" aria-label={tab} className={`flex min-h-0 flex-1 flex-col ${tab === "Activity" ? "" : "lg:overflow-y-auto lg:p-px"}`}>
            <div className={`flex w-full flex-col ${tab === "Activity" ? "min-h-0 flex-1" : tab === "Report" ? "@container" : "max-w-4xl"}`}>
              {tab === "Activity" && <Activity run={run} view={view} agent={agent} onAgent={setAgent} onFinding={openFinding} loading={loading} />}
              {tab === "To-do" && <Todos lists={todos} />}
              {tab === "Findings" && <Findings items={view.findings} loading={loading} open={finding} onOpen={setFinding} />}
              {tab === "Coverage" && <CoverageList view={view} />}
              {tab === "Report" && <Report run={run} findings={view.findings} />}
            </div>
          </div>
        </section>
        {/* Wide screens have room for the findings on their own side. */}
        {live && (
          <div data-reveal className="border-l border-kumo-hairline p-3 max-2xl:hidden lg:min-h-0 lg:overflow-y-auto">
            <FindingRail items={view.findings} onOpen={openFinding} />
          </div>
        )}
      </div>
    </div>
  );
}

function Header({ run }: { run: Run }) {
  const { refresh } = useLive();
  const action = useAction();
  const control = (body: object) => action.run(() => api("POST", runPath(run.name) + "/control", body)).then((ok) => ok && refresh());
  const live = isLive(run);
  const over = run.state === "finished" || run.state === "dead";
  const end = over ? run.updated_ms : Date.now();
  const running = ["running", "waiting", "paused"].includes(run.state);
  const paused = run.state === "paused";
  const found = severities.filter((s) => run.findings[s]);
  return (
    <header data-reveal className="grid gap-3 border-b border-kumo-hairline px-4 py-4 md:px-6">
      <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
        <div className="grid min-w-0 flex-1 basis-72 gap-1.5">
          <div className="no-print">
            <Breadcrumbs size="sm">
              <Breadcrumbs.Link href="/">Runs</Breadcrumbs.Link>
              <Breadcrumbs.Separator />
              <Breadcrumbs.Current>{run.name}</Breadcrumbs.Current>
            </Breadcrumbs>
          </div>
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-xl font-semibold" title={run.target}>
              {run.target || run.name}
            </h1>
            <span className="shrink-0">
              <StateLabel state={run.state} outcome={run.outcome} />
            </span>
          </div>
          <dl className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-kumo-subtle">
            {run.mode && <Fact name="Mode">{run.mode[0].toUpperCase() + run.mode.slice(1)} scan</Fact>}
            {!!run.started_ms && !!end && <Fact name="Time">{duration(end - run.started_ms)}</Fact>}
            {run.model && <Fact name="Model">{run.model}</Fact>}
            {!run.cap && <Fact name="Cost">{run.cost_known ? <Count value={run.cost} format={(v) => `$${v.toFixed(2)}`} /> : money(run.cost, false)}</Fact>}
          </dl>
        </div>
        {!!run.cap && (
          <div className="w-52 max-sm:w-full">
            <Meter label="Budget" value={Math.min(100, (run.cost / run.cap) * 100)} customValue={`$${run.cost.toFixed(2)} of $${run.cap.toFixed(2)}`} />
          </div>
        )}
        {!live && found.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {found.map((s) => (
              <Severity key={s} level={s} count={run.findings[s]} />
            ))}
          </span>
        )}
        <div className="no-print flex gap-2 empty:hidden">
          {running && !run.owned && (
            <span title="Started outside this dashboard, so it cannot be controlled from here.">
              <Badge variant="secondary">View only</Badge>
            </span>
          )}
          {running && run.owned && (
            <>
              <Button icon={paused ? Play : Pause} disabled={action.busy} onClick={() => control({ type: paused ? "resume" : "pause" })}>
                {paused ? "Resume" : "Pause"}
              </Button>
              <ConfirmButton
                size="base"
                icon={Stop}
                title="Stop this run?"
                about="The agents stop now. What they found is kept, and you can continue the run later."
                confirm="Stop run"
                disabled={action.busy}
                onConfirm={() => control({ type: "seize", reason: "stopped from the dashboard" })}
              >
                Stop
              </ConfirmButton>
            </>
          )}
          {run.state === "queued" && <Button onClick={() => action.run(() => api("DELETE", runPath(run.name) + "/queue")).then((ok) => ok && refresh())}>Leave the queue</Button>}
          {run.resumable && over && (
            <LinkButton href={`/new?resume=${encodeURIComponent(run.name)}`} variant="primary" icon={Play}>
              Continue this run
            </LinkButton>
          )}
        </div>
      </div>
      {run.state === "failed" && <pre className="max-h-48 overflow-auto rounded-lg bg-kumo-recessed p-3 font-mono text-[13px] whitespace-pre-wrap">{run.error}</pre>}
      <ErrorText>{action.error}</ErrorText>
    </header>
  );
}

/** Its name is for screen readers: the value explains itself. */
const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt className="sr-only">{name}</dt>
    <dd>{children}</dd>
  </div>
);
