"use client";

import { CommandPalette } from "@cloudflare/kumo";
import { Bell, GearSix, ListBullets, Plus, ShieldCheck, type Icon } from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { runPage, settingsTabs } from "@/lib/api";
import { useLive } from "./shell";
import { stateText } from "./ui";

type Item = { id: string; title: string; note?: string; href: string; icon: Icon };
type Group = { label: string; items: Item[] };

/** Search over runs, pages and settings, from anywhere with Ctrl K. */
export function Palette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { runs = [] } = useLive();
  const router = useRouter();
  const [search, setSearch] = useState("");
  const q = search.trim().toLowerCase();
  const groups: Group[] = [
    {
      label: "Go to",
      items: [
        { id: "new", title: "New run", href: "/new", icon: Plus },
        { id: "runs", title: "Runs", href: "/", icon: ListBullets },
        { id: "notes", title: "Notifications", href: "/notifications", icon: Bell },
      ],
    },
    { label: "Runs", items: runs.map((r) => ({ id: r.name, title: r.target || r.name, note: stateText(r.state, r.outcome), href: runPage(r.name), icon: ShieldCheck })) },
    { label: "Settings", items: settingsTabs.map((t) => ({ id: "set-" + t.id, title: t.label, href: `/settings?tab=${t.id}`, icon: GearSix })) },
  ]
    .map((g) => ({ ...g, items: g.items.filter((i) => !q || `${g.label} ${i.title} ${i.id}`.toLowerCase().includes(q)).slice(0, 8) }))
    .filter((g) => g.items.length);
  const change = (o: boolean) => {
    onOpenChange(o);
    if (!o) setSearch("");
  };
  const go = (i: Item) => {
    change(false);
    router.push(i.href);
  };
  return (
    <CommandPalette.Root<Group, Item>
      open={open}
      onOpenChange={change}
      items={groups}
      value={search}
      onValueChange={setSearch}
      itemToStringValue={(g) => g.label}
      getSelectableItems={(gs) => gs.flatMap((g) => g.items)}
      onSelect={go}
    >
      <CommandPalette.Input placeholder="Find a run, a page or a setting" />
      <CommandPalette.List>
        <CommandPalette.Results>
          {(g: Group) => (
            <CommandPalette.Group key={g.label} items={g.items}>
              <CommandPalette.GroupLabel>{g.label}</CommandPalette.GroupLabel>
              <CommandPalette.Items>
                {(i: Item) => (
                  <CommandPalette.Item key={i.id} value={i} onClick={() => go(i)}>
                    <span className="flex min-w-0 flex-1 items-center gap-3">
                      <i.icon size={16} className="shrink-0 text-kumo-subtle" aria-hidden />
                      <span className="truncate">{i.title}</span>
                      {i.note && <span className="ml-auto shrink-0 text-kumo-subtle">{i.note}</span>}
                    </span>
                  </CommandPalette.Item>
                )}
              </CommandPalette.Items>
            </CommandPalette.Group>
          )}
        </CommandPalette.Results>
        <CommandPalette.Empty>Nothing matches.</CommandPalette.Empty>
      </CommandPalette.List>
    </CommandPalette.Root>
  );
}
