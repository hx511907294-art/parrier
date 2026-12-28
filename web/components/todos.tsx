"use client";

import { Empty, LayerCard } from "@cloudflare/kumo";
import { CheckCircle, Circle, ListChecks, PlayCircle, WarningCircle } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { api, runPath } from "@/lib/api";

export type TodoList = { agent: string; items: { id: string; content: string; status: string; priority: string }[] };

/** Reading order: happening now, stuck, next, finished. */
const states = {
  in_progress: { rank: 0, label: "In progress", icon: PlayCircle, look: "text-kumo-warning" },
  blocked: { rank: 1, label: "Blocked", icon: WarningCircle, look: "text-kumo-danger" },
  pending: { rank: 2, label: "Pending", icon: Circle, look: "text-kumo-subtle" },
  done: { rank: 3, label: "Done", icon: CheckCircle, look: "text-kumo-success" },
};
const state = (status: string) => states[status as keyof typeof states] ?? states.pending;

/** The todo files are not in the event log, so they are read again whenever the log moves. */
export function useTodos(name: string, changed: unknown) {
  const [lists, setLists] = useState<TodoList[]>([]);
  useEffect(() => {
    const stop = new AbortController();
    api<{ lists: TodoList[] }>("GET", `${runPath(name)}/todos`, undefined, stop.signal).then(
      (r) => setLists(r.lists),
      () => {}, // the next change reads them again
    );
    return () => stop.abort();
  }, [name, changed]);
  return lists;
}

export function Todos({ lists }: { lists: TodoList[] }) {
  if (lists.length === 0) return <Empty size="sm" icon={<ListChecks size={32} className="text-kumo-subtle" />} title="Nothing planned yet" description="Agents write their plan here before they test." />;
  return (
    <LayerCard className="shrink-0 divide-y divide-kumo-hairline p-0">
      {lists.map(({ agent, items }) => (
        <section key={agent} className="grid gap-x-6 gap-y-2 px-5 py-4 sm:grid-cols-[9rem_minmax(0,1fr)]">
          <h3 className="font-semibold [overflow-wrap:anywhere]">
            {agent}{" "}
            <span className="ml-1 font-mono text-[13px] font-normal text-kumo-subtle">
              {items.filter((i) => i.status === "done").length}/{items.length}
            </span>
          </h3>
          <ul className="grid gap-2">
            {items
              .toSorted((a, b) => state(a.status).rank - state(b.status).rank)
              .map((item) => {
                const { label, icon: Icon, look } = state(item.status);
                return (
                  <li key={item.id} className="flex items-start gap-2">
                    <Icon aria-label={label} size={16} weight={item.status === "pending" ? "regular" : "fill"} className={`mt-0.5 shrink-0 ${look}`} />
                    <span className={`[overflow-wrap:anywhere] ${item.status === "done" ? "text-kumo-subtle line-through" : ""}`}>{item.content}</span>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}
    </LayerCard>
  );
}
