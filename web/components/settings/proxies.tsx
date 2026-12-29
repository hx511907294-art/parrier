"use client";

import { Badge, Button, Empty, LayerCard, LayerDialog, Tabs } from "@cloudflare/kumo";
import { ArrowsClockwise, GlobeHemisphereWest, Plus } from "@phosphor-icons/react";
import { useId, useState, type ReactNode } from "react";
import type { TabProps } from "@/app/settings/page";
import { api, type Proxy } from "@/lib/api";
import { Choices, ConfirmButton, ErrorText, Section, Textarea, useAction, when } from "../ui";

const path = (id: string) => "/settings/proxies/" + encodeURIComponent(id);
const state = (p: Proxy) => (!p.tested ? "untested" : p.healthy ? "working" : "failing");
const states = {
  working: { label: "Working", badge: "success" },
  failing: { label: "Not working", badge: "error" },
  untested: { label: "Not tested", badge: "neutral" },
} as const;
type Filter = "all" | keyof typeof states;

export function Proxies({ settings, reload }: TabProps) {
  const { proxies } = settings;
  const [wanted, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState(false);
  const [round, setRound] = useState(0);
  const [testing, setTesting] = useState<string>(); // a proxy id, or "all"
  const action = useAction();
  const by = (f: Filter) => (f === "all" ? proxies : proxies.filter((p) => state(p) === f));
  const working = by("working");
  const failing = by("failing");
  const filter = by(wanted).length ? wanted : "all"; // the last one of a kind may be gone
  const fastest = working.filter((p) => p.latency_ms).toSorted((a, b) => a.latency_ms! - b.latency_ms!)[0];
  const places = new Set(working.map((p) => p.geo).filter(Boolean));

  const change = (f: () => Promise<unknown>) => action.run(() => f().finally(reload));
  const test = async (id: string) => {
    setTesting(id);
    await change(() => api("POST", id === "all" ? "/settings/proxies/test" : path(id) + "/test", {}));
    setTesting(undefined);
  };
  const add = (
    <Button
      icon={Plus}
      variant="primary"
      onClick={() => {
        setRound((r) => r + 1);
        setAdding(true);
      }}
    >
      Add proxies
    </Button>
  );

  return (
    <div className="grid gap-8">
      <ErrorText>{settings.proxy_error || action.error}</ErrorText>
      {proxies.length === 0 ? (
        <Section title="Proxies" about="Where traffic to targets leaves from.">
          <Empty
            icon={<GlobeHemisphereWest size={40} className="text-kumo-subtle" />}
            title="Traffic leaves from this machine"
            description="Add proxies to send it from other addresses. When a target blocks one, the agents move to the next."
            contents={add}
          />
        </Section>
      ) : (
        <>
          <Section title="Routing" about="Where traffic to targets leaves from.">
            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Stat name="Working" tone={working.length ? "" : "text-kumo-danger"}>
                {working.length} <span className="text-sm font-normal text-kumo-subtle">of {proxies.length}</span>
              </Stat>
              <Stat name="Not working" tone={failing.length ? "text-kumo-danger" : ""}>
                {failing.length}
              </Stat>
              <Stat name="Fastest">{fastest ? `${fastest.latency_ms} ms` : "Unknown"}</Stat>
              <Stat name="Exit locations">{places.size || "Unknown"}</Stat>
            </dl>
            <Choices
              label="How to use them"
              value={settings.proxy_mode}
              onChange={(Mode) => change(() => api("PUT", "/settings/proxies/mode", { Mode }))}
              options={[
                { value: "single", label: "One proxy", hint: "All traffic uses the same one, until it is blocked" },
                { value: "pool", label: "Rotate", hint: "Traffic is spread over the working ones" },
              ]}
            />
            {working.length === 0 && <p className="text-kumo-warning">Only proxies that passed a test are used. Test them before the next run.</p>}
          </Section>

          <section data-reveal className="grid min-w-0 gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">Your proxies</h2>
              <div className="flex flex-wrap gap-2">
                <Button icon={ArrowsClockwise} loading={testing === "all"} disabled={action.busy} onClick={() => test("all")}>
                  Test all
                </Button>
                {add}
              </div>
            </div>
            <LayerCard className="p-0">
              <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-kumo-hairline px-5 py-2.5">
                <Tabs
                  size="sm"
                  value={filter}
                  onValueChange={(f) => setFilter(f as Filter)}
                  tabs={(["all", "working", "failing", "untested"] as Filter[]).filter((f) => f === "all" || by(f).length).map((f) => ({ value: f, label: `${f === "all" ? "All" : states[f].label} ${by(f).length}` }))}
                />
                {failing.length > 0 && (
                  <ConfirmButton
                    title={`Delete ${failing.length} not working?`}
                    about="Every proxy that failed its last test is removed from this list."
                    confirm="Delete them"
                    disabled={action.busy}
                    onConfirm={() =>
                      change(async () => {
                        for (const p of failing) await api("DELETE", path(p.id));
                      })
                    }
                  >
                    Delete not working
                  </ConfirmButton>
                )}
              </div>
              <ul className="divide-y divide-kumo-hairline">
                {by(filter).map((p) => (
                  <Row key={p.id} p={p} busy={action.busy} testing={testing === p.id || testing === "all"} onTest={() => test(p.id)} onDelete={() => change(() => api("DELETE", path(p.id)))} />
                ))}
              </ul>
            </LayerCard>
          </section>
        </>
      )}
      <LayerDialog.Root open={adding} onOpenChange={setAdding}>
        <AddForm key={round} reload={reload} onDone={() => setAdding(false)} />
      </LayerDialog.Root>
    </div>
  );
}

const Stat = ({ name, tone = "", children }: { name: string; tone?: string; children: ReactNode }) => (
  <div className="grid gap-0.5">
    <dt className="text-kumo-subtle">{name}</dt>
    <dd className={`text-xl font-semibold tabular-nums ${tone}`}>{children}</dd>
  </div>
);

function Row({ p, busy, testing, onTest, onDelete }: { p: Proxy; busy: boolean; testing: boolean; onTest: () => void; onDelete: () => void }) {
  const [scheme, rest] = p.url.split("://");
  const { label, badge } = states[state(p)];
  const facts = [
    p.healthy && p.geo,
    p.healthy && p.exit_ip && `Exits from ${p.exit_ip}`,
    p.healthy && p.latency_ms && `${p.latency_ms} ms`,
    p.uses && `Used ${p.uses} ${p.uses === 1 ? "time" : "times"}`,
    p.failures && `Blocked ${p.failures} ${p.failures === 1 ? "time" : "times"}`,
    p.tested && p.last_checked && `Tested ${when(Date.parse(p.last_checked))}`,
  ].filter(Boolean);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
      <div className="grid min-w-0 flex-1 basis-64 gap-0.5">
        <span className="flex min-w-0 items-center gap-2">
          <span className="shrink-0 rounded-md bg-kumo-recessed px-1.5 text-[12px] leading-5 font-medium text-kumo-subtle uppercase">{scheme}</span>
          <span className="truncate font-mono text-[13px]" title={p.url}>
            {rest?.replace("***@", "")}
          </span>
        </span>
        {facts.length > 0 && <span className="text-[13px] text-kumo-subtle">{facts.join(" · ")}</span>}
        {state(p) === "failing" && p.last_error && <span title={p.last_error} className="line-clamp-2 text-[13px] text-kumo-danger [overflow-wrap:anywhere]">{p.last_error}</span>}
      </div>
      <Badge appearance="dot" variant={badge}>
        {label}
      </Badge>
      <div className="flex gap-2">
        <Button size="sm" loading={testing} disabled={busy} onClick={onTest}>
          Test
        </Button>
        <ConfirmButton title="Delete this proxy?" about="Runs in progress keep using it until they end." confirm="Delete proxy" disabled={busy} onConfirm={onDelete}>
          Delete
        </ConfirmButton>
      </div>
    </li>
  );
}

function AddForm({ reload, onDone }: { reload: () => Promise<void>; onDone: () => void }) {
  const id = useId();
  const [text, setText] = useState("");
  const action = useAction();
  const urls = text.split(/\s+/).filter(Boolean);
  return (
    <LayerDialog.Content>
      <LayerDialog.Title>Add proxies</LayerDialog.Title>
      <LayerDialog.Description>They are tested right away with a real request. Passwords are never shown again.</LayerDialog.Description>
      <LayerDialog.Body>
        <form
          id={id}
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const ok = await action.run(async () => {
              await api("POST", "/settings/proxies", { urls });
              await api("POST", "/settings/proxies/test", {});
            });
            await reload(); // valid ones are added even when another was refused
            if (ok) onDone();
          }}
        >
          <Textarea label="Addresses" required spellCheck={false} mono value={text} onChange={setText} placeholder={"socks5://user:password@host:1080\nhttp://host:8080"} hint="One per line, with the port: http, https, socks5 or socks5h." />
          <ErrorText>{action.error}</ErrorText>
        </form>
      </LayerDialog.Body>
      <LayerDialog.Actions dismissLabel="Cancel">
        <LayerDialog.Action form={id} type="submit" loading={action.busy}>
          {urls.length > 1 ? `Add ${urls.length} and test` : "Add and test"}
        </LayerDialog.Action>
      </LayerDialog.Actions>
    </LayerDialog.Content>
  );
}
