"use client";

import { useState } from "react";
import type { TabProps } from "@/app/settings/page";
import { api } from "@/lib/api";
import { Choices, ErrorText, Input, SaveBar, Section, Select, Toggle, useAction } from "../ui";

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
