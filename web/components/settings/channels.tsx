"use client";

import { Badge, Banner, Button, LayerCard, Switch } from "@cloudflare/kumo";
import { CheckCircle, DiscordLogo, Flag, HandPalm, Info, PaperPlaneTilt, SlackLogo, TelegramLogo, WarningCircle } from "@phosphor-icons/react";
import { useEffect, useId, useState, type ReactNode } from "react";
import type { TabProps } from "@/app/settings/page";
import { api, SAVED, type Notify } from "@/lib/api";
import { Mark } from "../mark";
import { Choices, ErrorText, Input, SaveBar, Section, Select, Toggle, useAction } from "../ui";
import { Secret } from "./secret";

const channels = [
  {
    id: "discord", name: "Discord", about: "Posts to a channel through a webhook.", icon: DiscordLogo, tile: "bg-[#5865f2]",
    steps: ["Open the channel's settings.", "Go to Integrations, then Webhooks.", "Create a webhook and copy its address."],
  },
  {
    id: "slack", name: "Slack", about: "Posts to a channel through an incoming webhook.", icon: SlackLogo, tile: "bg-[#4a154b]",
    steps: ["Open your app at api.slack.com/apps.", "Turn on Incoming Webhooks.", "Add one to a channel and copy its address."],
  },
  {
    id: "telegram", name: "Telegram", about: "A bot writes to you, a group or a channel.", icon: TelegramLogo, tile: "bg-[#1f8fcb]",
    steps: ["Create a bot with @BotFather and copy its token.", "Send the bot a message, or add it to the group.", "Enter the chat id, or the @name of a channel."],
  },
];

const kinds = [
  { value: "approval", label: "An agent needs approval", icon: HandPalm, tone: "text-medium", title: "Approval needed", detail: "recon sqlmap on shop.example.com" },
  { value: "finding", label: "A finding is confirmed", icon: Flag, tone: "text-kumo-brand", title: "New high finding", detail: "SQL injection in the login form on shop.example.com" },
  { value: "finished", label: "A run finishes", icon: CheckCircle, tone: "text-kumo-success", title: "Run finished: completed", detail: "shop.example.com" },
  { value: "died", label: "A run dies", icon: WarningCircle, tone: "text-kumo-danger", title: "Run died", detail: "shop.example.com" },
];

export function Notifications({ settings, reload }: TabProps) {
  const [form, setForm] = useState<Notify>(settings.notify);
  const action = useAction();
  const set = (change: Partial<Notify>) => setForm({ ...form, ...change });
  const { notify, notify_errors } = settings;
  const ready: Record<string, boolean> = { discord: !!notify.discord, slack: !!notify.slack, telegram: !!notify.telegram_token && !!notify.telegram_chat };
  const fields: Record<string, ReactNode> = {
    discord: <Secret label="Webhook address" placeholder="https://discord.com/api/webhooks/…" value={form.discord} onChange={(discord) => set({ discord })} />,
    slack: <Secret label="Webhook address" placeholder="https://hooks.slack.com/services/…" value={form.slack} onChange={(slack) => set({ slack })} />,
    telegram: (
      <>
        <Secret label="Bot token" placeholder="123456:ABC…" value={form.telegram_token} onChange={(telegram_token) => set({ telegram_token })} />
        <Input label="Chat" mono placeholder="-100123456 or @channel" value={form.telegram_chat} onChange={(e) => set({ telegram_chat: e.target.value })} />
      </>
    ),
  };
  const sample = kinds.find((k) => k.value === "finding" && form.kinds.includes(k.value)) ?? kinds.find((k) => form.kinds.includes(k.value));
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
      <section data-reveal className="grid min-w-0 gap-3">
        <div className="grid gap-0.5">
          <h2 className="text-lg font-semibold">Channels</h2>
          <p className="max-w-[70ch] text-kumo-subtle">Get a message when something needs you, even with the dashboard closed.</p>
        </div>
        <LayerCard className="divide-y divide-kumo-hairline p-0">
          {channels.map((c) => (
            <Channel key={c.id} channel={c} ready={ready[c.id]} failure={notify_errors[c.id]} reload={reload}>
              {fields[c.id]}
            </Channel>
          ))}
        </LayerCard>
      </section>
      <Section title="What to send" about="The same for every channel.">
        <div className="grid gap-x-10 gap-y-6 lg:grid-cols-2">
          <div className="grid content-start gap-5">
            <fieldset className="grid gap-1">
              <legend className="mb-2 font-medium">Events</legend>
              {kinds.map(({ value, label, icon: Icon, tone }) => (
                <div key={value} className="flex items-center gap-3 py-1.5">
                  <Icon size={18} aria-hidden className={`shrink-0 ${tone}`} />
                  <span className="flex-1">{label}</span>
                  <Switch
                    variant="neutral"
                    aria-label={label}
                    checked={form.kinds.includes(value)}
                    onCheckedChange={(on) => set({ kinds: on ? [...form.kinds, value] : form.kinds.filter((k) => k !== value) })}
                  />
                </div>
              ))}
            </fieldset>
            <Select
              label="Findings from"
              hint="Also decides which findings show up in the dashboard's notifications."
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
          </div>
          <div className="grid content-start gap-5">
            <Toggle
              label="Include the target and titles"
              hint="Off, messages only say what happened. On, target names and finding titles are sent to these services."
              checked={form.details}
              onChange={(details) => set({ details })}
            />
            <figure className="grid gap-2">
              <figcaption className="font-medium">Example message</figcaption>
              <div className="flex gap-3 rounded-lg bg-kumo-recessed px-4 py-3">
                <Mark className="mt-0.5 h-5 shrink-0" />
                <p aria-live="polite" className="min-w-0 [overflow-wrap:anywhere]">
                  {sample ? `Parrier: ${sample.title}` : "Nothing is sent: every event is off."}
                  {sample && form.details && <span className="block">{sample.detail}</span>}
                </p>
              </div>
            </figure>
          </div>
        </div>
      </Section>
      <SaveBar action={action} />
    </form>
  );
}

function Channel({ channel: c, ready, failure, reload, children }: { channel: (typeof channels)[number]; ready: boolean; failure?: string; reload: () => Promise<void>; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const test = useAction();
  const Logo = c.icon;
  const broken = ready && !!failure && !test.done;
  return (
    <div className="grid gap-4 px-5 py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-lg text-white ${c.tile}`}>
          <Logo size={24} weight="fill" />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h3 className="font-semibold">{c.name}</h3>
          <p className="text-kumo-subtle">{c.about}</p>
        </div>
        <Badge appearance="dot" variant={broken ? "error" : ready ? "success" : "neutral"}>
          {broken ? "Last message failed" : ready ? "Connected" : "Not set up"}
        </Badge>
        <div className="flex gap-2">
          {ready && (
            <Button size="sm" icon={PaperPlaneTilt} loading={test.busy} onClick={() => test.run(() => api("POST", "/settings/notify/test", { Channel: c.id })).then(reload)}>
              Send a test
            </Button>
          )}
          <Button size="sm" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
            {open ? "Close" : ready ? "Edit" : "Set up"}
          </Button>
        </div>
      </div>
      <span role="status" className="text-kumo-success empty:hidden">
        {test.done && "Test sent."}
      </span>
      <ErrorText>{test.error || (broken && `Last message failed: ${failure}`)}</ErrorText>
      <div id={id} hidden={!open} className={open ? "grid gap-x-10 gap-y-5 sm:grid-cols-2 sm:pl-14" : ""}>
        <div className="grid content-start gap-4">{children}</div>
        <ol className="grid list-decimal content-start gap-1.5 pl-5 text-kumo-subtle">
          {c.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}
