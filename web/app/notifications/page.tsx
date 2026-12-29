"use client";

import { Empty, LayerCard, LinkButton, Tabs } from "@cloudflare/kumo";
import { Bell, CheckCircle, Flag, HandPalm, PlugsConnected, WarningCircle, type Icon } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useLive } from "@/components/shell";
import { Page, Severity, Skeleton } from "@/components/ui";
import { runPage, type Notice } from "@/lib/api";
import { useReorder } from "@/lib/motion";

const kinds: Record<string, { icon: Icon; tile: string }> = {
  approval: { icon: HandPalm, tile: "bg-medium/12 text-medium" },
  finding: { icon: Flag, tile: "bg-kumo-brand/12 text-kumo-brand" },
  finished: { icon: CheckCircle, tile: "bg-kumo-success/12 text-kumo-success" },
  died: { icon: WarningCircle, tile: "bg-kumo-danger/12 text-kumo-danger" },
};
const filters = [
  { value: "all", label: "All", has: () => true },
  { value: "approval", label: "Approvals", has: (k: string) => k === "approval" },
  { value: "finding", label: "Findings", has: (k: string) => k === "finding" },
  { value: "runs", label: "Runs", has: (k: string) => k === "finished" || k === "died" },
];
const day = (ms: number) => {
  const d = new Date(ms).toDateString();
  if (d === new Date().toDateString()) return "Today";
  if (d === new Date(Date.now() - 864e5).toDateString()) return "Yesterday";
  return new Date(ms).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
};

export default function Notifications() {
  const { notices, runs } = useLive();
  const [filter, setFilter] = useState("all");
  // The shell marks them read at once. "New" stays just long enough to see which were.
  const [fresh, setFresh] = useState<number[]>([]);
  const unread = notices.filter((n) => !n.read).map((n) => n.id).join();
  useEffect(() => {
    if (unread) setFresh((old) => [...old, ...unread.split(",").map(Number)]);
  }, [unread]);
  useEffect(() => {
    if (!fresh.length) return;
    const t = setTimeout(() => setFresh([]), 4000);
    return () => clearTimeout(t);
  }, [fresh]);

  const active = filters.find((f) => f.value === filter) ?? filters[0];
  const shown = notices.filter((n) => active.has(n.kind));
  const days = Map.groupBy(shown, (n) => day(n.id));
  const list = useReorder<HTMLDivElement>(shown.map((n) => n.id).join());
  return (
    <Page
      title="Notifications"
      about="Approvals that wait for you, confirmed findings and how runs ended."
      actions={
        <LinkButton variant="secondary" href="/settings?tab=notifications" icon={PlugsConnected}>
          Discord, Slack and Telegram
        </LinkButton>
      }
    >
      {notices.length === 0 ? (
        <div data-reveal>{runs ? <Empty icon={<Bell size={40} className="text-kumo-subtle" />} title="Nothing yet" description="Approvals, new findings and finished runs show up here." /> : <Skeleton className="h-64" />}</div>
      ) : (
        <>
          <div data-reveal className="min-w-0 overflow-x-auto">
            <Tabs
              variant="segmented"
              value={filter}
              onValueChange={setFilter}
              tabs={filters.map((f) => ({ value: f.value, label: `${f.label} ${notices.filter((n) => f.has(n.kind)).length}` }))}
            />
          </div>
          <div ref={list} data-reveal className="grid gap-6">
            {shown.length === 0 && <p className="text-kumo-subtle">None of this kind yet.</p>}
            {[...days].map(([name, items]) => (
              <section key={name} className="grid gap-x-6 gap-y-2 md:grid-cols-[8rem_minmax(0,1fr)]">
                <h2 className="pt-3 font-semibold">{name}</h2>
                <LayerCard className="p-0">
                  <ul className="divide-y divide-kumo-hairline">
                    {items.map((n) => (
                      <Row key={n.id} n={n} isNew={fresh.includes(n.id)} />
                    ))}
                  </ul>
                </LayerCard>
              </section>
            ))}
          </div>
        </>
      )}
    </Page>
  );
}

function Row({ n, isNew }: { n: Notice; isNew: boolean }) {
  const { icon: I, tile } = kinds[n.kind] ?? { icon: Bell, tile: "bg-kumo-recessed text-kumo-subtle" };
  return (
    <li data-row={n.id} className="relative">
      {isNew && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-kumo-brand" />}
      <Link href={runPage(n.run)} className="flex gap-4 px-4 py-3.5 hover:bg-kumo-tint">
        <span className={`grid size-9 shrink-0 place-items-center rounded-full ${tile}`}>
          <I size={18} weight="fill" aria-hidden />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2 font-semibold">
            {n.kind === "finding" ? "New finding" : n.title}
            {n.kind === "finding" && <Severity level={n.severity} />}
            {isNew && <span className="text-[13px] font-medium text-kumo-brand">New</span>}
          </span>
          {n.detail && <span className="line-clamp-2 [overflow-wrap:anywhere]">{n.detail}</span>}
          <span className="truncate font-mono text-[12px] text-kumo-subtle">{n.run}</span>
        </span>
        <time dateTime={new Date(n.id).toISOString()} className="shrink-0 text-[13px] text-kumo-subtle">
          {new Date(n.id).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
        </time>
      </Link>
    </li>
  );
}
