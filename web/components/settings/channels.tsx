"use client";

import { Badge, Banner, Button } from "@cloudflare/kumo";
import { Info, PaperPlaneTilt } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { TabProps } from "@/app/settings/page";
import { api, SAVED, type Notify } from "@/lib/api";
import { Checks, Choices, ErrorText, Input, SaveBar, Section, Select, Toggle, useAction } from "../ui";

const kinds = [
  { value: "approval", label: "An agent needs approval" },
  { value: "finding", label: "A finding is confirmed" },
  { value: "finished", label: "A run finishes" },
  { value: "died", label: "A run dies" },
];

/** A secret field: a saved value is kept until something else is typed. */
function Secret({ value, onChange, ...p }: { label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  const saved = value === SAVED;
  return (
    <div className="flex items-start gap-2">
      <Input
        {...p}
        className="flex-1"
        type="password"
        mono
        autoComplete="off"
        value={saved ? "" : value}
        placeholder={saved ? "Saved" : ""}
        onChange={(e) => onChange(e.target.value)}
      />
      {saved && (
        <Button className="mt-7" variant="ghost" onClick={() => onChange("")}>
          Remove
        </Button>
      )}
    </div>
  );
}

export function Notifications({ settings, reload }: TabProps) {
  const [form, setForm] = useState<Notify>(settings.notify);
  const action = useAction();
  const set = (change: Partial<Notify>) => setForm({ ...form, ...change });
  const channel = (Channel: string, ready: boolean) => <TestButton Channel={Channel} ready={ready} failure={settings.notify_errors[Channel]} reload={reload} />;
  return (
    <form
      className="grid gap-8"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!(await action.run(() => api("PUT", "/settings/notify", form)))) return;
        // Secrets that were just saved become masked, like after a reload.
        setForm({ ...form, discord: form.discord && SAVED, slack: form.slack && SAVED, telegram_token: form.telegram_token && SAVED });
        await reload();
      }}
    >
      <Section title="Discord">
        <Secret label="Webhook address" hint="Channel settings, Integrations, Webhooks." value={form.discord} onChange={(discord) => set({ discord })} />
        {channel("discord", !!settings.notify.discord)}
      </Section>
      <Section title="Slack">
        <Secret label="Webhook address" hint="An incoming webhook of your Slack app." value={form.slack} onChange={(slack) => set({ slack })} />
        {channel("slack", !!settings.notify.slack)}
      </Section>
      <Section title="Telegram">
        <div className="grid gap-3 sm:grid-cols-2">
          <Secret label="Bot token" hint="From @BotFather." value={form.telegram_token} onChange={(telegram_token) => set({ telegram_token })} />
          <Input label="Chat" mono value={form.telegram_chat} onChange={(e) => set({ telegram_chat: e.target.value })} hint="A chat id or @channel. Message the bot once first." />
        </div>
        {channel("telegram", !!settings.notify.telegram_token && !!settings.notify.telegram_chat)}
      </Section>
      <Section title="What to send">
        <Checks legend="Events" options={kinds} value={form.kinds} onChange={(kinds) => set({ kinds })} />
        <Select
          label="Findings from"
          className="max-w-xs"
          value={form.min_severity}
          onChange={(min_severity) => set({ min_severity })}
          options={[
            { value: "critical", label: "Critical only" },
            { value: "high", label: "High and above" },
            { value: "medium", label: "Medium and above" },
            { value: "low", label: "Low and above" },
            { value: "info", label: "Everything" },
          ]}
        />
        <Toggle
          label="Include the target and titles"
          hint="Off, messages only say what happened. On, target names and finding titles are sent to these services."
          checked={form.details}
          onChange={(details) => set({ details })}
        />
      </Section>
      <SaveBar action={action} />
    </form>
  );
}

function TestButton({ Channel, ready, failure, reload }: { Channel: string; ready: boolean; failure?: string; reload: () => Promise<void> }) {
  const action = useAction();
  if (!ready) return null;
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="sm" icon={PaperPlaneTilt} loading={action.busy} onClick={() => action.run(() => api("POST", "/settings/notify/test", { Channel })).then(reload)}>
        Send a test
      </Button>
      <span role="status" className="text-kumo-success">
        {action.done && "Sent"}
      </span>
      <ErrorText>{action.error || (failure && !action.done && `Last message failed: ${failure}`)}</ErrorText>
    </div>
  );
}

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
        {settings.remote.mode && (
          <div role="status" className="grid justify-items-start gap-2 rounded-lg bg-kumo-recessed px-4 py-3">
            <Badge appearance="dot" variant={tunnel.state === "on" ? "success" : tunnel.state === "failed" ? "error" : "neutral"}>
              {{ on: "Connected", connecting: "Connecting", failed: "Not connected", off: "Off" }[tunnel.state]}
            </Badge>
            {tunnel.url && (
              <a className="font-mono text-[13px] break-all underline underline-offset-3" href={tunnel.url} target="_blank" rel="noreferrer">
                {tunnel.url}
              </a>
            )}
            {tunnel.error && <p className="text-[13px] break-words text-kumo-subtle">{tunnel.error}</p>}
          </div>
        )}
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
        {form.mode === "quick" && (
          <Input
            label="Allowed email"
            type="email"
            className="max-w-md"
            value={form.allowed_mail}
            onChange={(e) => set({ allowed_mail: e.target.value })}
            hint="Recommended. Cloudflare then asks for a code sent to this email before the login page."
          />
        )}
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
  );
}
