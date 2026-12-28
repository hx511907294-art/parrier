"use client";

import { Badge, Button, Empty } from "@cloudflare/kumo";
import { ArrowsClockwise, GlobeHemisphereWest } from "@phosphor-icons/react";
import { useState } from "react";
import type { TabProps } from "@/app/settings/page";
import { api, type Proxy } from "@/lib/api";
import { Choices, ConfirmButton, ErrorText, Input, SaveBar, Section, Select, Textarea, Toggle, useAction } from "../ui";

export function EngineForm({ settings, reload }: TabProps) {
  const [form, setForm] = useState(settings.engine);
  const action = useAction();
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  return (
    <form
      className="grid gap-8"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await action.run(() => api("PUT", "/settings/engine", form))) await reload();
      }}
    >
      <Section title="Starting choices" about="New runs begin with these. Each run can change them.">
        <Choices
          label="Traffic"
          value={form.posture}
          onChange={(posture) => set({ posture })}
          options={[
            { value: "quiet", label: "Quiet", hint: "Slow, few requests" },
            { value: "balanced", label: "Balanced", hint: "Normal speed" },
            { value: "loud", label: "Loud", hint: "Fast, easy to notice" },
          ]}
        />
        <Toggle label="Hide target data from the model provider" hint="Hosts, addresses and credentials are replaced before they leave this machine." checked={form.privacy} onChange={(privacy) => set({ privacy })} />
      </Section>
      <Section title="Scope">
        <Input label="Never attack" mono value={form.target_bans ?? ""} onChange={(e) => set({ target_bans: e.target.value })} hint="Domains, separated by commas." />
        <Input
          label="Allow despite the built-in bans"
          mono
          value={form.target_allow ?? ""}
          onChange={(e) => set({ target_allow: e.target.value })}
          hint="Domains, separated by commas. Only ones you may test."
        />
      </Section>
      <Section title="Engine">
        <div className="grid gap-5 sm:grid-cols-2">
          <Input label="Turn limit" type="number" min={0} step={1} value={form.max_turns || ""} onChange={(e) => set({ max_turns: Number(e.target.value) })} hint="Empty uses the default." />
          <Input label="Agents at the same time" type="number" min={0} step={1} value={form.max_agents || ""} onChange={(e) => set({ max_agents: Number(e.target.value) })} hint="Empty uses the default." />
          <Select
            label="Reasoning effort"
            value={form.reasoning_effort ?? ""}
            onChange={(reasoning_effort) => set({ reasoning_effort })}
            options={[
              { value: "", label: "Model default" },
              { value: "none", label: "None" },
              { value: "low", label: "Low" },
              { value: "medium", label: "Medium" },
              { value: "high", label: "High" },
              { value: "max", label: "Max" },
            ]}
          />
          <Input label="Sandbox image" mono value={form.sandbox_image ?? ""} onChange={(e) => set({ sandbox_image: e.target.value })} hint="Empty uses the published image." />
        </div>
      </Section>
      <SaveBar action={action} />
    </form>
  );
}

export function Proxies({ settings, reload }: TabProps) {
  const [urls, setUrls] = useState("");
  const add = useAction();
  const action = useAction();
  const [testing, setTesting] = useState(false);
  const some = settings.proxies.length > 0;
  return (
    <div className="grid gap-8">
      <Section
        title="Proxies"
        about="Where traffic to targets leaves from."
        actions={
          some && (
            <Button
              icon={ArrowsClockwise}
              loading={testing}
              disabled={action.busy}
              onClick={async () => {
                setTesting(true);
                await action.run(() => api("POST", "/settings/proxies/test", {}).then(reload));
                setTesting(false);
              }}
            >
              Test all
            </Button>
          )
        }
      >
        <ErrorText>{settings.proxy_error || action.error}</ErrorText>
        {some ? (
          <>
            <Choices
              label="How to use them"
              value={settings.proxy_mode}
              onChange={(Mode) => action.run(() => api("PUT", "/settings/proxies/mode", { Mode }).then(reload))}
              options={[
                { value: "single", label: "One proxy", hint: "All traffic uses the same one" },
                { value: "pool", label: "Rotate", hint: "Traffic is spread over the working ones" },
              ]}
            />
            <ul className="divide-y divide-kumo-hairline">
              {settings.proxies.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 last:pb-0">
                  <div className="grid min-w-0 flex-1 basis-56">
                    <span className="truncate font-mono text-[13px]">{p.url}</span>
                    <span className="text-[13px] text-kumo-subtle">{about(p)}</span>
                  </div>
                  <Badge appearance="dot" variant={!p.tested ? "neutral" : p.healthy ? "success" : "error"}>
                    {!p.tested ? "Not tested" : p.healthy ? "Working" : "Not working"}
                  </Badge>
                  <ConfirmButton
                    title="Delete this proxy?"
                    about="Runs in progress keep using it until they end."
                    confirm="Delete proxy"
                    disabled={action.busy}
                    onConfirm={() => action.run(() => api("DELETE", "/settings/proxies/" + encodeURIComponent(p.id)).then(reload))}
                  >
                    Delete
                  </ConfirmButton>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <Empty size="sm" icon={<GlobeHemisphereWest size={32} className="text-kumo-subtle" />} title="No proxies" description="Traffic to targets leaves from this machine's address." />
        )}
      </Section>
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          const ok = await add.run(() => api("POST", "/settings/proxies", { urls: urls.split(/\s+/).filter(Boolean) }));
          if (ok) setUrls("");
          await reload(); // valid ones are added even when another was refused
        }}
      >
        <Section title="Add proxies">
          <Textarea
            label="Addresses"
            required
            spellCheck={false}
            mono
            value={urls}
            onChange={setUrls}
            hint="One per line, for example socks5://user:password@host:1080. Passwords are hidden after saving."
          />
        </Section>
        <SaveBar action={add} label="Add" />
      </form>
    </div>
  );
}

const about = (p: Proxy) => (p.healthy ? [p.geo, p.exit_ip, p.latency_ms && `${p.latency_ms} ms`].filter(Boolean).join(", ") : p.last_error);

export function Password() {
  const empty = { Current: "", Next: "", again: "" };
  const [form, setForm] = useState(empty);
  const [mismatch, setMismatch] = useState(false);
  const action = useAction();
  return (
    <form
      className="grid max-w-md gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setMismatch(form.Next !== form.again);
        if (form.Next !== form.again) return;
        if (await action.run(() => api("POST", "/password", { Current: form.Current, Next: form.Next }))) setForm(empty);
      }}
    >
      <Section title="Change the password" about="Every other device is logged out.">
      <Input label="Current password" type="password" required autoComplete="current-password" value={form.Current} onChange={(e) => setForm({ ...form, Current: e.target.value })} />
      <Input label="New password" type="password" required minLength={12} autoComplete="new-password" hint="At least 12 characters." value={form.Next} onChange={(e) => setForm({ ...form, Next: e.target.value })} />
      <Input label="New password again" type="password" required autoComplete="new-password" value={form.again} onChange={(e) => setForm({ ...form, again: e.target.value })} />
      <ErrorText>{mismatch && "The two passwords are different."}</ErrorText>
      </Section>
      <SaveBar action={action} label="Change password" />
    </form>
  );
}
