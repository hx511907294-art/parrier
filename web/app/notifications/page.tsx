"use client";

import { Empty, LayerCard, LinkButton } from "@cloudflare/kumo";
import { Bell, CheckCircle, Flag, HandPalm, PlugsConnected, WarningCircle, type Icon } from "@phosphor-icons/react";
import Link from "next/link";
import { useEffect } from "react";
import { useLive } from "@/components/shell";
import { Page, Severity, Skeleton } from "@/components/ui";
import { api, runPage, type Notice } from "@/lib/api";
import { useReorder } from "@/lib/motion";

const icons: Record<string, [Icon, string]> = {
  approval: [HandPalm, "text-medium"],
  finding: [Flag, "text-kumo-brand"],
  finished: [CheckCircle, "text-kumo-success"],
  died: [WarningCircle, "text-kumo-danger"],
};
const day = (ms: number) => {
  const d = new Date(ms).toDateString();
  if (d === new Date().toDateString()) return "Today";
  if (d === new Date(Date.now() - 864e5).toDateString()) return "Yesterday";
  return new Date(ms).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
};

export default function Notifications() {
  const { notices, runs, refresh } = useLive();
  const unread = notices.some((n) => !n.read);
  // Opening the page reads them, after long enough to see which are new.
  useEffect(() => {
    if (!unread) return;
    const t = setTimeout(() => api("POST", "/notifications/read", {}).then(refresh, () => {}), 4000);
    return () => clearTimeout(t);
  }, [unread, refresh]);

  const days = Map.groupBy(notices, (n) => day(n.id));
  const list = useReorder<HTMLDivElement>(notices.map((n) => n.id).join());
  return (
    <Page
      title="Notifications"
      actions={
        <LinkButton variant="secondary" href="/settings?tab=notifications" icon={PlugsConnected}>
          Discord, Slack and Telegram
        </LinkButton>
      }
    >
      {notices.length === 0 ? (
        <div data-reveal>{runs ? <Empty icon={<Bell size={40} className="text-kumo-subtle" />} title="Nothing yet" description="Approvals, new findings and finished runs show up here." /> : <Skeleton className="h-64" />}</div>
      ) : (
        <div ref={list} data-reveal className="grid gap-6">
          {[...days].map(([name, items]) => (
            <section key={name} className="grid gap-3">
              <h2 className="font-semibold">{name}</h2>
              <LayerCard className="p-1">
                <ul>
                  {items.map((n) => (
                    <Row key={n.id} n={n} />
                  ))}
                </ul>
              </LayerCard>
            </section>
          ))}
        </div>
      )}
    </Page>
  );
}

function Row({ n }: { n: Notice }) {
  const [I, tone] = icons[n.kind] ?? [Bell, "text-kumo-subtle"];
  return (
    <li data-row={n.id}>
      <Link href={runPage(n.run)} className="flex gap-3 rounded-md px-4 py-3 hover:bg-kumo-tint">
        <span className="flex h-lh items-center">
          <I size={18} className={tone} aria-hidden />
        </span>
        <span className="grid min-w-0 flex-1">
          <span className={`flex flex-wrap items-center gap-2 ${n.read ? "" : "font-semibold"}`}>
            {n.kind === "finding" ? "New finding" : n.title}
            {n.kind === "finding" && <Severity level={n.severity} />}
            {!n.read && <span className="text-[13px] font-medium text-kumo-brand">New</span>}
          </span>
          <span className="truncate text-kumo-subtle">{n.detail}</span>
        </span>
        <time className="shrink-0 text-[13px] leading-[inherit] text-kumo-subtle">{new Date(n.id).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</time>
      </Link>
    </li>
  );
}
