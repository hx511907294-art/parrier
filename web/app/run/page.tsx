"use client";

import { Breadcrumbs, Button, Collapsible, Empty, LayerCard, LinkButton, Meter, Table, Tabs } from "@cloudflare/kumo";
import { Binoculars, CaretDown, Pause, Play, Stop } from "@phosphor-icons/react";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Activity } from "@/components/activity";
import { Count } from "@/components/count";
import { PendingCard } from "@/components/pending";
import { Report, ReportText } from "@/components/report";
import { Sea } from "@/components/sea";
import { useLive } from "@/components/shell";
import { ConfirmButton, duration, ErrorText, money, Severity, Skeleton, StateLabel, useAction } from "@/components/ui";
import { api, ApiError, errorText, isLive, runPath, severities, type AgentRow, type Run } from "@/lib/api";
import { gsap, still, useGSAP, useReveal } from "@/lib/motion";
import { applyLines, emptyView, tree, type Finding, type Line, type RunView } from "@/lib/run";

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

const tabs = ["Activity", "Findings", "Coverage", "Report"] as const;
type Tab = (typeof tabs)[number];

function RunPage({ run }: { run: Run }) {
  const { view, loading, error } = useEvents(run.name);
  const [picked, setTab] = useState<Tab>();
  const tab = picked ?? (run.state === "finished" ? "Report" : "Activity");
  const [agent, setAgent] = useState<string>();
  const live = isLive(run);
  const page = useReveal<HTMLDivElement>();
  const panel = useRef<HTMLDivElement>(null);
  const counts: Partial<Record<Tab, number>> = { Findings: view.findings.length, Coverage: view.coverage.length };

  useGSAP(
    () => {
      if (picked && !still()) gsap.from(panel.current, { opacity: 0, y: 8, duration: 0.25, clearProps: "transform,opacity" });
    },
    { dependencies: [picked] },
  );

  return (
    <div ref={page} className="lg:grid lg:h-[100dvh] lg:grid-rows-[auto_minmax(0,1fr)]">
      <Header run={run} />
      <div className={`grid gap-6 p-4 md:px-8 lg:min-h-0 lg:py-0 ${live ? "lg:grid-cols-[minmax(20rem,5fr)_minmax(0,8fr)]" : ""}`}>
        {live && (
          <div className="grid min-w-0 content-start gap-5 lg:min-h-0 lg:overflow-y-auto lg:px-1 lg:py-5">
            {run.pending.map((p) => (
              <PendingCard key={p.id} run={run} item={p} />
            ))}
            <LayerCard data-reveal className="overflow-hidden p-0">
              <Sea className="h-64 lg:h-[36dvh]" runs={[run]} selected={agent} onSelect={(_, a) => setAgent(a === agent ? undefined : a)} />
              <Agents run={run} view={view} selected={agent} onSelect={setAgent} />
            </LayerCard>
          </div>
        )}
        <section data-reveal className="flex min-w-0 flex-col lg:min-h-0 lg:py-5">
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
            {tab === "Activity" && <Activity run={run} view={view} agent={agent} onAgent={setAgent} loading={loading} />}
            {tab === "Findings" && <Findings items={view.findings} loading={loading} />}
            {tab === "Coverage" && <CoverageList view={view} />}
            {tab === "Report" && <Report run={run} />}
          </div>
        </section>
      </div>
    </div>
  );
}

function Header({ run }: { run: Run }) {
  const { refresh } = useLive();
  const action = useAction();
  const control = (body: object) => action.run(() => api("POST", runPath(run.name) + "/control", body)).then((ok) => ok && refresh());
  const over = run.state === "finished" || run.state === "dead";
  const end = over ? run.updated_ms : Date.now();
  const running = ["running", "waiting", "paused"].includes(run.state);
  const paused = run.state === "paused";
  return (
    <header data-reveal className="grid gap-4 border-b border-kumo-hairline px-4 py-4 md:px-8">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <div className="grid min-w-0 flex-1 basis-60 gap-1">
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
        </div>
        <div className="no-print flex gap-2">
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
      <dl className="flex flex-wrap items-end gap-x-8 gap-y-3 [&_dt]:text-[13px] [&_dt]:text-kumo-subtle">
        {run.cap ? (
          <div className="w-56">
            <Meter label="Budget" value={Math.min(100, (run.cost / run.cap) * 100)} customValue={`$${run.cost.toFixed(2)} of $${run.cap.toFixed(2)}`} />
          </div>
        ) : (
          <Fact name="Cost">{run.cost_known ? <Count value={run.cost} format={(v) => `$${v.toFixed(2)}`} /> : money(run.cost, false)}</Fact>
        )}
        {!!run.started_ms && !!end && <Fact name="Time">{duration(end - run.started_ms)}</Fact>}
        {run.mode && <Fact name="Mode">{run.mode[0].toUpperCase() + run.mode.slice(1)}</Fact>}
        {run.model && (
          <Fact name="Model">
            <span className="font-mono text-[13px]">{run.model}</span>
          </Fact>
        )}
        {severities.some((s) => run.findings[s]) && (
          <Fact name="Findings">
            <span className="flex flex-wrap gap-1">
              {severities
                .filter((s) => run.findings[s])
                .map((s) => (
                  <Severity key={s} level={s} count={run.findings[s]} />
                ))}
            </span>
          </Fact>
        )}
      </dl>
      {running && !run.owned && <p className="text-kumo-subtle">Started outside this dashboard, so it can be watched here but not controlled.</p>}
      {run.state === "failed" && <pre className="max-h-48 overflow-auto rounded-lg bg-kumo-recessed p-3 font-mono text-[13px] whitespace-pre-wrap">{run.error}</pre>}
      <ErrorText>{action.error}</ErrorText>
    </header>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

function Agents({ run, view, selected, onSelect }: { run: Run; view: RunView; selected?: string; onSelect: (a?: string) => void }) {
  const waits = (a: AgentRow) => run.pending.some((p) => p.agent === a.name);
  const doing = (a: AgentRow) => {
    if (waits(a)) return "Waiting for you";
    if (a.status !== "running") return a.status.charAt(0).toUpperCase() + a.status.slice(1);
    if (run.state === "paused") return "Paused";
    return a.tool ? `Using ${a.tool}` : "Thinking";
  };
  const color = (a: AgentRow) => (waits(a) ? "bg-kumo-warning" : a.status === "running" ? "bg-kumo-success" : a.status === "failed" ? "bg-kumo-danger" : "bg-kumo-interact");
  if (run.agents.length === 0) return <p className="border-t border-kumo-hairline px-5 py-4 text-kumo-subtle">The lead agent is getting ready.</p>;
  return (
    <section className="border-t border-kumo-hairline p-2">
      <div className="flex min-h-8 items-center justify-between px-3">
        <h2 className="font-semibold">Agents</h2>
        {selected && (
          <Button size="xs" variant="ghost" onClick={() => onSelect(undefined)}>
            Show all
          </Button>
        )}
      </div>
      <ul>
        {tree(run.agents).map(({ agent: a, depth }) => (
          <li key={a.name} className={`flex items-center gap-2 rounded-md pr-1 hover:bg-kumo-tint ${a.name === selected ? "bg-kumo-tint" : ""}`}>
            <button
              aria-pressed={a.name === selected}
              onClick={() => onSelect(a.name === selected ? undefined : a.name)}
              style={{ paddingLeft: 12 + Math.min(depth, 4) * 16 }}
              className={`flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-md pr-2 text-left ${a.status === "running" ? "" : "text-kumo-subtle"}`}
            >
              <span aria-hidden className={`size-2 shrink-0 rounded-full ${color(a)}`} />
              <span className="max-w-[45%] shrink-0 truncate font-medium">{a.name}</span>
              <span className="min-w-0 flex-1 truncate text-kumo-subtle">{doing(a)}</span>
              <span className="font-mono text-[13px] text-kumo-subtle">{view.usage[a.name] ? `$${view.usage[a.name].cost.toFixed(2)}` : ""}</span>
            </button>
            {a.name === selected && a.name !== "lead" && a.status === "running" && run.owned && <StopAgent run={run} agent={a.name} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function StopAgent({ run, agent }: { run: Run; agent: string }) {
  const action = useAction();
  return (
    <>
      <ConfirmButton
        size="xs"
        title={`Stop ${agent}?`}
        about="The lead agent continues without it."
        confirm="Stop agent"
        disabled={action.busy}
        onConfirm={() => action.run(() => api("POST", runPath(run.name) + "/control", { type: "stop_agent", agent }))}
      >
        Stop
      </ConfirmButton>
      <ErrorText>{action.error}</ErrorText>
    </>
  );
}

function Findings({ items, loading }: { items: Finding[]; loading: boolean }) {
  const [open, setOpen] = useState<string>();
  if (items.length === 0)
    return loading ? (
      <Skeleton className="h-40" />
    ) : (
      <Empty size="sm" icon={<Binoculars size={32} className="text-kumo-subtle" />} title="Nothing found" description="Only results that were reproduced are listed as findings." />
    );
  const order = (f: Finding) => severities.indexOf(f.severity as (typeof severities)[number]) + (f.lead ? 10 : 0);
  return (
    <ul className="grid gap-3">
      {items
        .toSorted((a, b) => order(a) - order(b))
        .map((f) => (
          <li key={f.id}>
            <LayerCard className="p-0">
              <Collapsible.Root open={open === f.id} onOpenChange={(o) => setOpen(o ? f.id : undefined)}>
                <Collapsible.Trigger className="group flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-5 py-4 text-left hover:bg-kumo-tint">
                  <Severity level={f.severity} />
                  <span className="min-w-0 flex-1 basis-60 font-semibold [overflow-wrap:anywhere]">{f.title}</span>
                  {f.lead && <span className="text-kumo-subtle">Not confirmed</span>}
                  {f.cvss !== undefined && <span className="font-mono text-[13px] text-kumo-subtle">CVSS {f.cvss}</span>}
                  <CaretDown aria-hidden className="text-kumo-subtle transition-transform group-data-[panel-open]:rotate-180" />
                </Collapsible.Trigger>
                <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
                  <FindingDetails f={f} />
                </Collapsible.Panel>
              </Collapsible.Root>
            </LayerCard>
          </li>
        ))}
    </ul>
  );
}

function FindingDetails({ f }: { f: Finding }) {
  const parts: [string, ReactNode][] = [
    ["Where", f.endpoints.length > 0 && <span className="font-mono text-[13px] whitespace-pre-line [overflow-wrap:anywhere]">{f.endpoints.join("\n")}</span>],
    ["Description", f.description && <ReportText source={f.description} />],
    ["Evidence", f.evidence && <pre>{f.evidence}</pre>],
    ["Proof of concept", f.poc && <pre>{f.poc}</pre>],
    ["How to fix it", f.remediation && <ReportText source={f.remediation} />],
  ];
  return (
    <dl className="grid gap-5 border-t border-kumo-hairline px-5 py-4 [&_.report]:text-[14px] [&_dd>pre]:max-h-96 [&_dd>pre]:overflow-auto [&_dd>pre]:rounded-lg [&_dd>pre]:bg-kumo-recessed [&_dd>pre]:p-3 [&_dd>pre]:font-mono [&_dd>pre]:text-[13px] [&_dd>pre]:whitespace-pre-wrap [&_dd>pre]:[overflow-wrap:anywhere]">
      {parts.map(
        ([name, body]) =>
          body && (
            <div key={name} className="min-w-0">
              <dt className="mb-1 font-medium">{name}</dt>
              <dd>{body}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

const outcomeColor: Record<string, string> = { reported: "font-medium text-kumo-brand", needs_follow_up: "text-medium" };

function CoverageList({ view }: { view: RunView }) {
  if (view.coverage.length === 0) return <Empty size="sm" icon={<Binoculars size={32} className="text-kumo-subtle" />} title="Nothing recorded" description="Agents record here what they tested and how it ended." />;
  return (
    <LayerCard className="shrink-0 overflow-x-auto p-0">
      <Table>
        <Table.Header>
          <Table.Row>
            <Table.Head>Surface</Table.Head>
            <Table.Head>Tested for</Table.Head>
            <Table.Head>Result</Table.Head>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {view.coverage.map((c, i) => (
            <Table.Row key={i}>
              <Table.Cell className="font-mono text-[13px] [overflow-wrap:anywhere]">{c.surface}</Table.Cell>
              <Table.Cell>{c.risk.replaceAll("_", " ")}</Table.Cell>
              <Table.Cell className={outcomeColor[c.outcome] ?? "text-kumo-subtle"}>{c.outcome.replaceAll("_", " ")}</Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
    </LayerCard>
  );
}
