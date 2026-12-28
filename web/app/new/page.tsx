"use client";

import { Banner, Button, Checkbox, LayerCard, LinkButton } from "@cloudflare/kumo";
import { RocketLaunch, Warning } from "@phosphor-icons/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { fetchModels, ModelPicker } from "@/components/model-picker";
import { useLive } from "@/components/shell";
import { Choices, ErrorText, Input, Page, Section, Select, Skeleton, Textarea, Toggle, useAction } from "@/components/ui";
import { api, errorText, runPage, runPath, type Launch, type Settings } from "@/lib/api";

export default function NewRunPage() {
  return (
    <Suspense>
      <ByName />
    </Suspense>
  );
}

function ByName() {
  const resume = useSearchParams().get("resume") ?? "";
  return <NewRun key={resume} resume={resume} />;
}

function NewRun({ resume }: { resume: string }) {
  const [settings, setSettings] = useState<Settings>();
  const [form, setForm] = useState<Launch>();
  const [saved, setSaved] = useState(true);
  const [source, setSource] = useState<"address" | "app">("address");
  const [error, setError] = useState("");
  const action = useAction();
  const router = useRouter();
  const { refresh } = useLive();

  useEffect(() => {
    Promise.all([api<Settings>("GET", "/settings"), resume ? api<{ launch: Launch; saved: boolean }>("GET", runPath(resume) + "/resume") : undefined]).then(
      ([s, old]) => {
        setSettings(s);
        setSaved(old?.saved ?? true);
        // No saved choice (a new run, or an old one) means the servers switched on in settings.
        const mcp = old?.launch.mcp ?? (s.mcp_servers ?? []).filter((m) => m.enabled).map((m) => m.name);
        setForm({
          ...(old?.launch ?? {
            target: "", scan_mode: "standard", budget: 0, auto: false, stop_when_done: false, coverage: "light",
            privacy: s.engine.privacy, posture: s.engine.posture, provider: s.selected, roles: s.role_models,
          }),
          mcp,
        });
      },
      (e) => setError(errorText(e)),
    );
  }, [resume]);

  if (error)
    return (
      <div className="grid justify-items-start gap-4 p-4 md:p-8">
        <ErrorText>{error}</ErrorText>
        <LinkButton variant="secondary" href="/">Back to runs</LinkButton>
      </div>
    );
  if (!settings || !form) return (
      <div className="mx-auto grid max-w-5xl gap-6 p-4 md:p-8">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-96" />
      </div>
    );

  const set = (change: Partial<Launch>) => setForm({ ...form, ...change });
  const provider = settings.providers.find((p) => p.id === form.provider);
  if (!settings.providers.length && !settings.env_model)
    return (
      <Page title="Connect a model first" about="The agents need a model provider. Add one with its API key, then come back here.">
        <div data-reveal>
          <LinkButton href="/settings?tab=models" variant="primary">
            Connect a model
          </LinkButton>
        </div>
      </Page>
    );

  const submit = async () => {
    // Always an explicit list: [] means no servers, never the defaults.
    const body = { ...form, mcp: form.mcp ?? [], app: resume || source === "app" ? form.app : undefined, target: !resume && source === "app" ? "" : form.target };
    let name = resume;
    const ok = await action.run(async () => {
      if (resume) await api("POST", runPath(resume) + "/resume", body);
      else name = (await api<{ name: string }>("POST", "/runs", body)).name;
    });
    if (!ok) return;
    refresh();
    router.push(runPage(name));
  };
  const target = resume ? form.app || form.target : source === "app" ? form.app : form.target;
  const own = form.model || provider?.default_model || "";
  const model = provider ? [provider.label, own].filter(Boolean).join(", ") : settings.env_model;
  const summary: [string, string][] = [
    ["Target", target || "Not set"],
    ["Depth", form.scan_mode],
    ["Approvals", form.auto ? "Automatic" : "Ask me"],
    ["Model", model || "Not chosen"],
    ["Budget", form.budget ? `$${form.budget.toFixed(2)}` : "No limit"],
    ["Target data", form.privacy ? "Hidden from the model" : "Sent to the model"],
  ];
  const servers = settings.mcp_servers ?? [];
  if (servers.length) summary.push(["MCP servers", form.mcp?.length ? form.mcp.join(", ") : "None"]);

  return (
    <Page
      title={resume ? "Resume run" : "New run"}
      about={
        resume
          ? saved
            ? "These are the choices it started with. Change what you need."
            : "This run started outside the dashboard, so its choices are unknown. These are the safest ones."
          : undefined
      }
    >
      <form
        className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="grid min-w-0 gap-8">
          <Section title="Target">
            {resume ? (
              <Input label="Address or app" mono value={form.app || form.target} disabled hint="A resumed run keeps its target." />
            ) : (
              <>
                {settings.apps.length > 0 && (
                  <Choices
                    label="What to test"
                    value={source}
                    onChange={setSource}
                    options={[
                      { value: "address", label: "An address", hint: "Web app, API, host or installed Android app" },
                      { value: "app", label: "An app file", hint: "APK or bundle in the targets folder" },
                    ]}
                  />
                )}
                {source === "app" ? (
                  <Select label="App file" placeholder="Choose a file" value={form.app ?? ""} onChange={(app) => set({ app })} options={settings.apps.map((a) => ({ value: a, label: a }))} />
                ) : (
                  <Input
                    label="Address"
                    mono
                    required
                    autoFocus
                    autoCapitalize="none"
                    spellCheck={false}
                    value={form.target}
                    onChange={(e) => set({ target: e.target.value })}
                    hint="For example https://app.example.com, 10.0.0.5 or android://com.example.app"
                  />
                )}
              </>
            )}
            <Textarea
              label="Instructions"
              value={form.instruction ?? ""}
              onChange={(instruction) => set({ instruction })}
              hint="Optional. Scope limits, test accounts or what to focus on."
            />
          </Section>

          <Section title="How to test">
            <Choices
              label="Depth"
              value={form.scan_mode}
              onChange={(scan_mode) => set({ scan_mode })}
              options={[
                { value: "quick", label: "Quick", hint: "The most likely problems" },
                { value: "standard", label: "Standard", hint: "A balanced assessment" },
                { value: "deep", label: "Deep", hint: "Slower and costs the most" },
              ]}
            />
            <Choices
              label="Approvals"
              value={form.auto ? "auto" : "ask"}
              onChange={(v) => set({ auto: v === "auto" })}
              options={[
                { value: "ask", label: "Ask me", hint: "Risky actions wait for your approval" },
                { value: "auto", label: "Automatic", hint: "Nothing waits for you, risky actions included" },
              ]}
            />
            <div className="grid gap-5 sm:grid-cols-2">
              <Select
                label="Traffic"
                value={form.posture}
                onChange={(posture) => set({ posture })}
                options={[
                  { value: "quiet", label: "Quiet: slow, few requests" },
                  { value: "balanced", label: "Balanced" },
                  { value: "loud", label: "Loud: fast, easy to notice" },
                ]}
              />
              <Select
                label="Coverage checklist"
                value={form.coverage}
                onChange={(coverage) => set({ coverage })}
                options={[
                  { value: "light", label: "Light" },
                  { value: "web-default", label: "Web application" },
                  { value: "api-default", label: "API" },
                  { value: "android", label: "Android" },
                ]}
              />
            </div>
          </Section>

          <Section title="Model and limits">
            <div className="grid gap-5 sm:grid-cols-2">
              <Select
                label="Provider"
                placeholder="Choose a provider"
                value={form.provider}
                onChange={(id) => set({ provider: id, model: undefined })}
                hint={Object.keys(form.roles ?? {}).length ? "Some roles use their own model, from settings." : undefined}
                options={[
                  ...(settings.env_model ? [{ value: "", label: `${settings.env_model} (environment)` }] : []),
                  ...settings.providers.map((p) => ({ value: p.id, label: p.label })),
                ]}
              />
              {provider ? (
                <ModelPicker
                  key={provider.id}
                  label="Model"
                  required
                  models={provider.models}
                  load={() => fetchModels(provider.id)}
                  value={own}
                  onChange={(m) => set({ model: m })}
                  hint={provider.prices && own !== provider.default_model ? `Costs use the prices saved for ${provider.default_model || "this provider"}.` : undefined}
                />
              ) : (
                <span className="max-sm:hidden" />
              )}
              <Input
                label="Budget in dollars"
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                value={form.budget || ""}
                onChange={(e) => set({ budget: Number(e.target.value) })}
                hint={provider && !provider.prices ? "Set this provider's prices in settings to use a budget." : "Empty means no limit."}
              />
              <Input
                label="Turn limit"
                type="number"
                min={0}
                step={1}
                value={form.max_turns || ""}
                onChange={(e) => set({ max_turns: Number(e.target.value) })}
                hint="Empty uses the limit in settings."
              />
            </div>
            <Toggle
              label="Hide target data from the model provider"
              hint="Hosts, addresses and credentials are replaced before they leave this machine, and restored in the results."
              checked={form.privacy}
              onChange={(privacy) => set({ privacy })}
            />
            <Toggle
              label="Stop when the instructions are done"
              hint="Needs instructions."
              disabled={!form.instruction?.trim()}
              checked={form.stop_when_done && !!form.instruction?.trim()}
              onChange={(stop_when_done) => set({ stop_when_done })}
            />
          </Section>

          {servers.length > 0 && (
            <Section title="MCP servers">
              <Checkbox.Group
                legend="Servers for this run"
                appearance="card"
                value={form.mcp ?? []}
                onValueChange={(mcp) => set({ mcp })}
                description="Every ticked server must be used by the agents before the scan can finish."
              >
                {servers.map((m) => (
                  <Checkbox.Item key={m.name} value={m.name} label={m.name} description={m.description.split("\n")[0]} />
                ))}
              </Checkbox.Group>
            </Section>
          )}
        </div>

        <aside data-reveal className="grid gap-4 lg:sticky lg:top-8">
          <LayerCard className="grid gap-4 px-5 py-4">
            <h2 className="text-lg font-semibold">Summary</h2>
            <dl className="grid gap-3">
              {summary.map(([name, value]) => (
                <div key={name}>
                  <dt className="text-[13px] text-kumo-subtle">{name}</dt>
                  <dd className={`[overflow-wrap:anywhere] ${name === "Target" || name === "MCP servers" ? "font-mono text-[13px]" : "first-letter:uppercase"}`}>{value}</dd>
                </div>
              ))}
            </dl>
            <ErrorText>{action.error}</ErrorText>
            <Button type="submit" variant="primary" size="lg" icon={RocketLaunch} className="w-full justify-center" loading={action.busy} disabled={!target}>
              {resume ? "Resume run" : "Start run"}
            </Button>
          </LayerCard>
          <Banner size="sm" variant="alert" icon={<Warning weight="fill" />} description="Parrier attacks what you point it at. Test only systems you own or have written permission to test." />
        </aside>
      </form>
    </Page>
  );
}
