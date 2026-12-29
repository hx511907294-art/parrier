"use client";

import { Collapsible, Empty, LayerCard } from "@cloudflare/kumo";
import { Binoculars, CaretDown } from "@phosphor-icons/react";
import { useEffect, useRef, type ReactNode } from "react";
import { severityRank } from "@/lib/api";
import { still } from "@/lib/motion";
import type { Finding, RunView } from "@/lib/run";
import { isProse } from "@/lib/code";
import { Code } from "./code";
import { ReportText } from "./report";
import { Severity, severityColor, Skeleton } from "./ui";

const rank = (f: Finding) => severityRank(f.severity) + (f.lead ? 10 : 0);
/** Worst first, unconfirmed ones last. */
export const bySeverity = (items: Finding[]) => items.toSorted((a, b) => rank(a) - rank(b));

/** The findings beside the activity, always in sight. */
export function FindingRail({ items, onOpen, className = "" }: { className?: string; items: Finding[]; onOpen: (id: string) => void }) {
  return (
    <section aria-label="Findings" className={`grid gap-1 ${className}`}>
      <h2 className="flex min-h-7 items-center px-2 font-semibold">
        Findings <span className="ml-2 font-mono text-[13px] font-normal text-kumo-subtle">{items.length || ""}</span>
      </h2>
      {items.length === 0 && <p className="px-2 text-kumo-subtle">Nothing reproduced so far.</p>}
      <ul>
        {bySeverity(items).map((f) => (
          <li key={f.id}>
            <button onClick={() => onOpen(f.id)} className="grid w-full gap-0.5 rounded-lg px-2 py-1.5 text-left hover:bg-kumo-tint">
              <span className="line-clamp-2 [overflow-wrap:anywhere]">{f.title}</span>
              <span className={`text-[13px] font-medium capitalize ${severityColor(f.severity)}`}>
                {f.severity}
                {f.lead && <span className="font-normal text-kumo-subtle normal-case"> not confirmed</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Findings({ items, loading, open, onOpen }: { items: Finding[]; loading: boolean; open?: string; onOpen: (id?: string) => void }) {
  const list = useRef<HTMLUListElement>(null);
  // Opened from elsewhere on the page: bring it into view.
  useEffect(() => {
    if (open) list.current?.querySelector(`[data-finding="${CSS.escape(open)}"]`)?.scrollIntoView({ block: "nearest", behavior: still() ? "auto" : "smooth" });
  }, [open]);
  if (items.length === 0)
    return loading ? (
      <Skeleton className="h-40" />
    ) : (
      <Empty size="sm" icon={<Binoculars size={32} className="text-kumo-subtle" />} title="Nothing found" description="Only results that were reproduced are listed as findings." />
    );
  return (
    <ul ref={list} className="grid gap-3">
      {bySeverity(items).map((f) => (
        <li key={f.id} data-finding={f.id} className="min-w-0 scroll-mt-2">
          <LayerCard className="p-0">
            <Collapsible.Root open={open === f.id} onOpenChange={(o) => onOpen(o ? f.id : undefined)}>
              <Collapsible.Trigger className="group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 rounded-lg px-5 py-3.5 text-left hover:bg-kumo-tint">
                <span className="grid min-w-0 gap-1">
                  <span className="font-semibold [overflow-wrap:anywhere]">{f.title}</span>
                  <span className="flex min-w-0 items-center gap-3 text-[13px] text-kumo-subtle">
                    <Severity level={f.severity} />
                    {f.lead && <span className="shrink-0">Not confirmed</span>}
                    {f.cvss !== undefined && <span className="shrink-0 font-mono">CVSS {f.cvss}</span>}
                    <span className="truncate font-mono">{f.endpoints[0]}</span>
                  </span>
                </span>
                <CaretDown aria-hidden className="text-kumo-subtle transition-transform group-data-[panel-open]:rotate-180" />
              </Collapsible.Trigger>
              <Collapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0">
                <Details f={f} />
              </Collapsible.Panel>
            </Collapsible.Root>
          </LayerCard>
        </li>
      ))}
    </ul>
  );
}

function Details({ f }: { f: Finding }) {
  // Fenced or written as sentences: formatted text. Raw output: a code block.
  const mixed = (text: string) => (text.includes("```") || isProse(text) ? <ReportText source={text} /> : <Code text={text} />);
  const parts: [string, ReactNode][] = [
    ["What is wrong", f.description && <ReportText source={f.description} />],
    [
      "Where",
      f.endpoints.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {f.endpoints.map((e) => (
            <li key={e} className="rounded-md bg-kumo-recessed px-2 py-1 font-mono text-[13px] [overflow-wrap:anywhere]">
              {e}
            </li>
          ))}
        </ul>
      ),
    ],
    ["Evidence", f.evidence && mixed(f.evidence)],
    ["Proof of concept", f.poc && mixed(f.poc)],
    ["How to fix it", f.remediation && <ReportText source={f.remediation} />],
  ];
  return (
    <dl className="divide-y divide-kumo-hairline border-t border-kumo-hairline [&_.report]:text-[14px]">
      {parts.map(
        ([name, body]) =>
          body && (
            <div key={name} className="grid min-w-0 gap-x-8 gap-y-2 px-5 py-4 @3xl:grid-cols-[9rem_minmax(0,1fr)]">
              <dt className="font-semibold">{name}</dt>
              <dd className="min-w-0 max-w-3xl">{body}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

const outcomes: Record<string, { rank: number; look: string }> = { reported: { rank: 0, look: "text-kumo-brand" }, needs_follow_up: { rank: 1, look: "text-medium" } };
const words = (s: string) => s.replaceAll("_", " ");

/** What was tested, joined by result: what was found, what is open, what held. */
export function CoverageList({ view }: { view: RunView }) {
  if (view.coverage.length === 0) return <Empty size="sm" icon={<Binoculars size={32} className="text-kumo-subtle" />} title="Nothing recorded" description="Agents record here what they tested and how it ended." />;
  const groups = Object.entries(Object.groupBy(view.coverage, (c) => c.outcome)).toSorted(([a], [b]) => (outcomes[a]?.rank ?? 2) - (outcomes[b]?.rank ?? 2));
  return (
    <LayerCard className="shrink-0 divide-y divide-kumo-hairline p-0">
      {groups.map(([outcome, rows = []]) => (
        <section key={outcome} className="grid gap-x-6 gap-y-2 px-5 py-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <h3 className={`font-semibold first-letter:uppercase ${outcomes[outcome]?.look ?? ""}`}>
            {words(outcome)} <span className="ml-1 font-mono text-[13px] font-normal text-kumo-subtle">{rows.length}</span>
          </h3>
          <ul className="grid gap-2">
            {rows.map((c, i) => (
              <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-6">
                <span className="font-mono text-[13px] [overflow-wrap:anywhere]">{c.surface}</span>
                <span className="text-kumo-subtle">{words(c.risk)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </LayerCard>
  );
}
