"use client";

import { Empty, Input, LayerCard, LinkButton, Table, Tabs } from "@cloudflare/kumo";
import { MagnifyingGlass, Plus } from "@phosphor-icons/react";
import Link from "next/link";
import { useRef, useState } from "react";
import { Count } from "@/components/count";
import { PendingCard } from "@/components/pending";
import { useLive } from "@/components/shell";
import { Fins } from "@/components/stage";
import { money, Page, Severity, Skeleton, StateLabel, when } from "@/components/ui";
import { isLive, runPage, severities, type Run } from "@/lib/api";
import { runFins } from "@/lib/fins";
import { useReorder } from "@/lib/motion";

export default function Runs() {
  const { runs, max } = useLive();
  if (!runs)
    return (
      <div className="mx-auto grid max-w-7xl gap-4 p-4 md:p-8">
        <Skeleton className="h-9 w-32" />
        <Skeleton className="h-24" />
        <Skeleton className="h-80" />
      </div>
    );
  if (runs.length === 0) return <Welcome />;

  const live = runs.filter(isLive);
  const pending = runs.flatMap((run) => run.pending.map((item) => ({ run, item })));
  return (
    <Page
      wide
      title="Runs"
      actions={
        <LinkButton href="/new" variant="primary" icon={Plus}>
          New run
        </LinkButton>
      }
    >
      <LayerCard data-reveal className="overflow-hidden p-0">
        <LiveRuns runs={live} />
        <Stats runs={runs} live={live} max={max} waiting={pending.length} />
      </LayerCard>
      {pending.length > 0 && (
        <section data-reveal className="grid gap-3">
          <h2 className="text-lg font-semibold">Waiting for you</h2>
          <div className="grid items-start gap-3 xl:grid-cols-2">
            {pending.map((p) => (
              <PendingCard key={p.run.name + p.item.id} {...p} showRun />
            ))}
          </div>
        </section>
      )}
      <RunList runs={runs} />
    </Page>
  );
}

/** The table below says the same in text. */
function LiveRuns({ runs }: { runs: Run[] }) {
  const cells = useRef<HTMLDivElement>(null);
  const fins = runFins(runs);
  if (!fins.length) return null;
  return (
    <div ref={cells} aria-hidden className="relative flex flex-wrap justify-center gap-1 p-2">
      {fins.map((f) => (
        <Link key={f.id} href={runPage(f.id)} tabIndex={-1} className={`grid w-26 justify-items-center rounded-lg px-1.5 pb-1.5 text-[13px] hover:bg-kumo-tint sm:w-44 ${f.mood === "wait" ? "text-medium" : "text-kumo-subtle"}`}>
          <span data-fin={f.id} className="h-24 w-full" />
          <span className="max-w-full truncate">{f.label}</span>
        </Link>
      ))}
      <Fins fins={fins} cells={cells} />
    </div>
  );
}

function Welcome() {
  return (
    <Page title="Runs">
      <LayerCard data-reveal className="grid items-center gap-8 p-6 md:grid-cols-[16rem_minmax(0,1fr)] md:p-10">
        <img src="/mascot.webp" alt="" width={256} height={256} className="w-full max-w-64 rounded-lg" />
        <div className="grid justify-items-start gap-5">
          <div className="grid gap-1.5">
            <h2 className="text-2xl font-semibold">No runs yet</h2>
            <p className="max-w-[46ch] text-kumo-subtle">Connect a model in settings, then point Parrier at a web app, an API, a host or an Android app you are authorized to test.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/new" variant="primary">
              Start a run
            </LinkButton>
            <LinkButton variant="secondary" href="/settings">Connect a model</LinkButton>
          </div>
        </div>
      </LayerCard>
    </Page>
  );
}

function Stats({ runs, live, max, waiting }: { runs: Run[]; live: Run[]; max: number; waiting: number }) {
  const queued = runs.filter((r) => r.state === "queued").length;
  const count = (s: string) => runs.reduce((n, r) => n + (r.findings[s] ?? 0), 0);
  const known = runs.every((r) => r.cost_known);
  const items = [
    { label: "Running", value: <Count value={live.length} />, note: queued ? `${queued} queued, up to ${max} at once` : `Up to ${max} at once` },
    { label: "Waiting for you", value: <Count value={waiting} />, note: waiting ? "Answer below" : "Nothing to answer", tone: waiting ? "text-medium" : "" },
    { label: "Critical and high", value: <Count value={count("critical") + count("high")} />, note: `${count("critical")} critical in all runs` },
    { label: "Spent", value: <Count value={runs.reduce((n, r) => n + r.cost, 0)} format={(v) => `$${v.toFixed(2)}`} />, note: known ? "In all runs" : "Some runs have no prices" },
  ];
  return (
    <dl className="grid grid-cols-2 gap-px bg-kumo-hairline lg:grid-cols-4">
      {items.map((i) => (
        <div key={i.label} className="grid gap-0.5 bg-kumo-base px-5 py-4">
          <dt className="text-kumo-subtle">{i.label}</dt>
          <dd className={`text-2xl font-semibold ${i.tone ?? ""}`}>{i.value}</dd>
          <dd className="text-[13px] text-kumo-subtle">{i.note}</dd>
        </div>
      ))}
    </dl>
  );
}

const filters = {
  all: { label: "All", test: () => true },
  active: { label: "In progress", test: (r: Run) => isLive(r) || r.state === "queued" },
  ended: { label: "Ended", test: (r: Run) => !isLive(r) && r.state !== "queued" },
};

function RunList({ runs }: { runs: Run[] }) {
  const [filter, setFilter] = useState<keyof typeof filters>("all");
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const shown = runs.filter((r) => filters[filter].test(r) && `${r.target} ${r.name}`.toLowerCase().includes(q));
  const body = useReorder<HTMLTableSectionElement>(shown.map((r) => r.name).join());
  return (
    <section data-reveal className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs
          value={filter}
          onValueChange={(v) => setFilter(v as keyof typeof filters)}
          tabs={Object.entries(filters).map(([value, f]) => ({ value, label: `${f.label} ${runs.filter(f.test).length}` }))}
        />
        <Input aria-label="Search runs" type="search" placeholder="Search by target or name" className="w-full sm:ml-auto sm:w-72" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <LayerCard className="overflow-x-auto p-0">
        {shown.length === 0 ? (
          <Empty size="sm" icon={<MagnifyingGlass size={28} className="text-kumo-subtle" />} title="No runs match" description="Change the search or the filter." />
        ) : (
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>Target</Table.Head>
                <Table.Head>State</Table.Head>
                <Table.Head className="max-md:hidden">Findings</Table.Head>
                <Table.Head className="max-lg:hidden">Cost</Table.Head>
                <Table.Head className="max-lg:hidden">Started</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body ref={body}>
              {shown.map((r) => (
                <RunRow key={r.name} run={r} />
              ))}
            </Table.Body>
          </Table>
        )}
      </LayerCard>
    </section>
  );
}

function RunRow({ run }: { run: Run }) {
  const working = isLive(run) ? run.agents.filter((a) => a.status === "running").length : 0;
  return (
    <Table.Row data-row={run.name} className="relative hover:bg-kumo-tint">
      <Table.Cell className="w-2/5 max-w-0 min-w-44">
        {/* The link covers the whole row. */}
        <Link href={runPage(run.name)} className="block truncate font-medium after:absolute after:inset-0">
          {run.target || run.name}
        </Link>
        <span className="block truncate font-mono text-[13px] text-kumo-subtle">{run.name}</span>
        <span className="mt-1.5 block md:hidden">
          <FindingCounts run={run} />
        </span>
      </Table.Cell>
      <Table.Cell>
        <StateLabel state={run.state} outcome={run.outcome} />
        {working > 0 && (
          <span className="mt-1 block text-[13px] whitespace-nowrap text-kumo-subtle">
            {working} {working === 1 ? "agent" : "agents"} working
          </span>
        )}
      </Table.Cell>
      <Table.Cell className="max-md:hidden">
        <FindingCounts run={run} />
      </Table.Cell>
      <Table.Cell className="font-mono text-[13px] whitespace-nowrap max-lg:hidden">{money(run.cost, run.cost_known)}</Table.Cell>
      <Table.Cell className="whitespace-nowrap text-kumo-subtle max-lg:hidden">{when(run.started_ms)}</Table.Cell>
    </Table.Row>
  );
}

function FindingCounts({ run }: { run: Run }) {
  const found = severities.filter((s) => run.findings[s]);
  if (run.state === "failed") return <span className="line-clamp-2 text-[13px] text-kumo-subtle">{run.error}</span>;
  if (!found.length) return <span className="text-kumo-subtle">{run.leads ? `${run.leads} unconfirmed` : "None"}</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {found.map((s) => (
        <Severity key={s} level={s} count={run.findings[s]} />
      ))}
    </span>
  );
}
