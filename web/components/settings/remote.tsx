"use client";

import { Badge, Banner, Button, Empty, LayerCard, LinkButton } from "@cloudflare/kumo";
import { ArrowSquareOut, ClockCounterClockwise, Desktop, DeviceMobile, GlobeHemisphereWest, Info, LockSimple } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { TabProps } from "@/app/settings/page";
import { api, SAVED, type Login, type Settings } from "@/lib/api";
import { device } from "@/lib/device";
import { Choices, CopyButton, Input, SaveBar, Section, useAction, when } from "../ui";
import { Secret } from "./secret";

export function RemoteAccess({ settings, reload }: TabProps) {
  const [form, setForm] = useState({ ...settings.remote, hosts: settings.remote.allowed_hosts.join(", ") });
  const action = useAction();
  const { tunnel } = settings;
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });

  // The tunnel takes a few seconds to come up.
  const connecting = tunnel.state === "connecting";
  useEffect(() => {
    if (!connecting) return;
    const t = setInterval(reload, 2000);
    return () => clearInterval(t);
  }, [connecting, reload]);

  return (
    <div className="grid gap-8">
      <Status settings={settings} />
      <form
        className="grid gap-8"
        onSubmit={async (e) => {
          e.preventDefault();
          const { hosts, ...remote } = form;
          const ok = await action.run(() => api("PUT", "/settings/remote", { ...remote, allowed_hosts: hosts.split(/[\s,]+/).filter(Boolean) }));
          if (ok) set({ token: form.token && SAVED });
          await reload();
        }}
      >
        <Section title="Cloudflare Tunnel" about="Opens the dashboard from anywhere without changing your router. Whoever has the address and the password controls Parrier.">
          {!tunnel.available && <Banner size="sm" variant="alert" icon={<Info weight="fill" />} description="cloudflared is not installed on this machine. The Docker image includes it." />}
          <Choices
            label="Tunnel"
            value={form.mode}
            onChange={(mode) => set({ mode })}
            options={[
              { value: "", label: "Off" },
              { value: "quick", label: "Quick", hint: "No account. The address changes every time" },
              { value: "named", label: "Your domain", hint: "Needs a Cloudflare account and a fixed address" },
            ]}
          />
          {form.mode === "named" && (
            <div className="grid gap-5 sm:grid-cols-2">
              <Secret label="Tunnel token" hint="From the tunnel's page in Cloudflare." value={form.token} onChange={(token) => set({ token })} />
              <Input
                label="Public host name"
                mono
                required
                value={form.hostname}
                onChange={(e) => set({ hostname: e.target.value })}
                hint="In Cloudflare, point it to http://localhost:8787."
              />
            </div>
          )}
        </Section>
        <Section title="Other ways in">
          <Input
            label="Allowed host names"
            mono
            className="max-w-xl"
            value={form.hosts}
            onChange={(e) => set({ hosts: e.target.value })}
            hint="Names you use through Tailscale or your own proxy, separated by commas. IP addresses and localhost always work."
          />
        </Section>
        <SaveBar action={action} />
      </form>
      <Logins logins={settings.logins} />
    </div>
  );
}

/** Where the dashboard can be reached from, and at which address. */
function Status({ settings }: { settings: Settings }) {
  const { tunnel, remote } = settings;
  const state = remote.mode ? tunnel.state : "off";
  const [title, badge, tone] = (
    {
      on: ["Reachable from anywhere", "Connected", "success"],
      connecting: ["Opening the tunnel", "Connecting", "neutral"],
      failed: ["The tunnel did not open", "Not connected", "error"],
      off: ["Only on your own network", "Tunnel off", "neutral"],
    } as const
  )[state];
  const Icon = state === "off" ? LockSimple : GlobeHemisphereWest;
  return (
    <section data-reveal role="status" aria-label="Remote access status">
      <LayerCard className="grid gap-4 px-5 py-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span aria-hidden className={`grid size-11 shrink-0 place-items-center rounded-full ${state === "on" ? "bg-kumo-success/15 text-kumo-success" : "bg-kumo-recessed text-kumo-subtle"}`}>
            <Icon size={22} className={state === "connecting" ? "animate-pulse" : ""} />
          </span>
          <h2 className="min-w-0 flex-1 basis-48 text-xl font-semibold">{title}</h2>
          <Badge appearance="dot" variant={tone}>
            {badge}
          </Badge>
        </div>
        {tunnel.url && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-kumo-recessed py-2 pr-2 pl-4">
            <span className="min-w-0 flex-1 basis-64 font-mono text-[15px] [overflow-wrap:anywhere]">{tunnel.url}</span>
            <CopyButton text={tunnel.url} />
            <LinkButton size="sm" variant="secondary" href={tunnel.url} external icon={ArrowSquareOut}>
              Open
            </LinkButton>
          </div>
        )}
        {state === "failed" && tunnel.error && <p className="font-mono text-[13px] break-words text-kumo-subtle">{tunnel.error}</p>}
      </LayerCard>
    </section>
  );
}

const shown = 8;

function Logins({ logins }: { logins: Login[] }) {
  const [all, setAll] = useState(false);
  return (
    <section data-reveal className="grid min-w-0 gap-3">
      <div className="grid gap-0.5">
        <h2 className="text-lg font-semibold">Who logged in</h2>
        <p className="max-w-[70ch] text-kumo-subtle">
          The last 100 logins. An address you do not know means someone else has your password: change it. Logins that did not come through the tunnel show the address this server sees, which under Docker is Docker's own.
        </p>
      </div>
      <LayerCard className="p-0">
        {logins.length === 0 ? (
          <Empty size="sm" icon={<ClockCounterClockwise size={32} className="text-kumo-subtle" />} title="No logins recorded yet" description="The next login shows up here." />
        ) : (
          <ul className="divide-y divide-kumo-hairline">
            {logins.slice(0, all ? logins.length : shown).map((l, i) => {
              const d = device(l.agent);
              const I = d.phone ? DeviceMobile : Desktop;
              return (
                <li key={`${l.at}-${i}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-5 py-3">
                  <I size={20} className="text-kumo-subtle" aria-hidden />
                  <span className="grid min-w-0">
                    <span className="font-mono [overflow-wrap:anywhere]">{l.ip}</span>
                    <span className="text-[13px] text-kumo-subtle" title={l.agent}>
                      {d.name}
                    </span>
                  </span>
                  <span className="grid justify-items-end gap-1">
                    <Badge variant={l.via === "tunnel" ? "info" : "neutral"}>{l.via === "tunnel" ? "Tunnel" : "Direct"}</Badge>
                    <time dateTime={new Date(l.at).toISOString()} className="text-[13px] text-kumo-subtle">
                      {when(l.at)}
                    </time>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </LayerCard>
      {logins.length > shown && (
        <Button className="justify-self-start" variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${logins.length}`}
        </Button>
      )}
    </section>
  );
}
