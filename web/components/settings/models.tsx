"use client";

import { Badge, Button, LayerDialog } from "@cloudflare/kumo";
import { PencilSimple, Plus } from "@phosphor-icons/react";
import { useId, useState } from "react";
import type { TabProps } from "@/app/settings/page";
import { api, type ModelList, type Prices, type Provider, type Role } from "@/lib/api";
import { fetchModels, ModelPicker, providerPath as path } from "../model-picker";
import { ConfirmButton, ErrorText, Input, SaveBar, Section, Select, useAction } from "../ui";

export function Models({ settings, reload }: TabProps) {
  // The dialog keeps its last content while it closes.
  const [editing, setEditing] = useState<{ provider?: Provider; round: number }>({ round: 0 });
  const [open, setOpen] = useState(false);
  const edit = (provider?: Provider) => {
    setEditing((e) => ({ provider, round: e.round + 1 }));
    setOpen(true);
  };
  return (
    <div className="grid gap-8">
      <Section
        title="Providers"
        about="Services that run the agents' models."
        actions={
          <Button icon={Plus} variant={settings.providers.length ? "secondary" : "primary"} onClick={() => edit()}>
            Add provider
          </Button>
        }
      >
        {settings.providers.length === 0 ? (
          <p className="text-kumo-subtle">{settings.env_model ? `Runs use ${settings.env_model} from the environment.` : "None yet. Add one with its API key to start a run."}</p>
        ) : (
          <ul className="divide-y divide-kumo-hairline">
            {settings.providers.map((p) => (
              <ProviderRow key={p.id} provider={p} main={p.id === settings.selected} reload={reload} onEdit={() => edit(p)} />
            ))}
          </ul>
        )}
      </Section>
      {settings.providers.length > 0 && <Roles key={JSON.stringify([settings.selected, settings.role_models])} settings={settings} reload={reload} />}
      <LayerDialog.Root open={open} onOpenChange={setOpen}>
        <ProviderForm
          key={editing.round}
          provider={editing.provider}
          templates={editing.provider ? [] : settings.templates}
          onDone={async () => {
            await reload();
            setOpen(false);
          }}
        />
      </LayerDialog.Root>
    </div>
  );
}

function ProviderRow({ provider: p, main, reload, onEdit }: { provider: Provider; main: boolean; reload: () => Promise<void>; onEdit: () => void }) {
  const action = useAction();
  return (
    <li className="grid gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-56">
          <h3 className="flex flex-wrap items-center gap-2 font-semibold">
            {p.label}
            {main && <Badge variant="secondary">Main</Badge>}
          </h3>
        </div>
        <div className="flex gap-2">
          <Button size="sm" icon={PencilSimple} onClick={onEdit}>
            Edit
          </Button>
          <ConfirmButton title={`Delete ${p.label}?`} about="Its key is removed from this machine. Roles that use it go back to the main provider." confirm="Delete provider" disabled={action.busy} onConfirm={() => action.run(() => api("DELETE", path(p.id)).then(reload))}>
            Delete
          </ConfirmButton>
        </div>
      </div>
      <ModelPicker
        label="Model"
        className="max-w-md"
        models={p.models}
        load={() => fetchModels(p.id)}
        value={p.default_model}
        disabled={action.busy}
        onChange={(default_model) =>
          action.run(() => api("PUT", path(p.id), { label: p.label, protocol: p.protocol, base_url: p.base_url, key: "", default_model, prices: p.prices }).then(reload))
        }
      />
      <p className="text-[13px] text-kumo-subtle [overflow-wrap:anywhere]">
        {p.base_url}. Key {p.key || "missing"}. {p.prices ? "Prices set." : "No prices, so budgets are off."}
        {p.model_source === "curated" && " The provider did not list its models, so a built-in list is shown."}
      </p>
      <ErrorText>{action.error}</ErrorText>
    </li>
  );
}

const priceFields: [keyof Prices, string][] = [
  ["input_mtok", "Input"],
  ["cached_input_mtok", "Cached input"],
  ["output_mtok", "Output"],
];

function ProviderForm({ provider, templates, onDone }: { provider?: Provider; templates: TabProps["settings"]["templates"]; onDone: () => Promise<void> }) {
  const [form, setForm] = useState({
    label: provider?.label ?? "", protocol: provider?.protocol ?? "openai", base_url: provider?.base_url ?? "", key: "",
    default_model: provider?.default_model ?? "", prices: provider?.prices ?? ({} as Prices),
  });
  const action = useAction();
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const moved = provider && form.base_url !== provider.base_url;
  const template = templates.find((t) => t.base_url === form.base_url || t.anthropic_url === form.base_url);

  const reachable = /^https?:\/\/./.test(form.base_url) && (!!form.key.trim() || (!!provider && !moved));

  const id = useId();
  const submit = async () => {
    const ok = await action.run(async () => {
      if (provider) return api("PUT", path(provider.id), form);
      const { id } = await api<{ id: string }>("POST", "/settings/providers", form);
      // The model list is a convenience; the provider is saved without it.
      await api("POST", path(id) + "/models", {}).catch(() => {});
    });
    if (ok) await onDone();
  };

  return (
    <LayerDialog.Content size="lg">
      <LayerDialog.Title>{provider ? `Edit ${provider.label}` : "Add provider"}</LayerDialog.Title>
      <LayerDialog.Description>The key is stored on this machine and never shown again.</LayerDialog.Description>
      <LayerDialog.Body>
        <form
          id={id}
          className="grid gap-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {!provider && (
            <Select
              label="Service"
              className="sm:col-span-2"
              value={template?.name ?? ""}
              onChange={(name) => {
                const t = templates.find((x) => x.name === name);
                set({ default_model: "", ...(t ? { label: t.name, protocol: t.protocol, base_url: t.base_url } : { label: "", base_url: "" }) });
              }}
              options={[{ value: "", label: "Other" }, ...templates.map((t) => ({ value: t.name, label: t.name }))]}
            />
          )}
          <Input label="Name" required maxLength={80} value={form.label} onChange={(e) => set({ label: e.target.value })} />
          <Select
            label="API format"
            value={form.protocol}
            onChange={(protocol) => {
              const other = template?.anthropic_url && (protocol === "anthropic" ? template.anthropic_url : template.base_url);
              set({ protocol, ...(other ? { base_url: other } : {}) });
            }}
            options={[
              { value: "openai", label: "OpenAI compatible" },
              { value: "anthropic", label: "Anthropic" },
            ]}
          />
          <Input label="Base URL" className="sm:col-span-2" type="url" mono required value={form.base_url} onChange={(e) => set({ base_url: e.target.value })} />
          <Input
            label="API key"
            className="sm:col-span-2"
            type="password"
            mono
            autoComplete="off"
            required={!provider || moved}
            value={form.key}
            onChange={(e) => set({ key: e.target.value })}
            hint={!provider ? undefined : moved ? "A new address needs the key again." : `Saved as ${provider.key}. Leave empty to keep it.`}
          />
          <div className="sm:col-span-2">
            <ModelPicker
              key={[form.protocol, form.base_url, form.key].join(" ")}
              label="Model"
              required
              models={provider && !moved ? provider.models : []}
              load={() => api<ModelList>("POST", "/settings/models", { id: provider?.id ?? "", protocol: form.protocol, base_url: form.base_url, key: form.key })}
              value={form.default_model}
              onChange={(default_model) => set({ default_model })}
              disabled={!reachable}
              hint={reachable ? undefined : "Enter the address and key first, to load the provider's models."}
            />
          </div>
          <fieldset className="grid gap-2 sm:col-span-2">
            <legend className="mb-1.5 font-medium">Prices in dollars per million tokens</legend>
            <div className="grid gap-3 sm:grid-cols-3">
              {priceFields.map(([k, label]) => (
                <Input key={k} label={label} type="number" min={0} step="any" value={form.prices[k] || ""} onChange={(e) => set({ prices: { ...form.prices, [k]: Number(e.target.value) } })} />
              ))}
            </div>
            <p className="text-kumo-subtle">Needed to show costs and to use a budget.</p>
          </fieldset>
          <div className="empty:hidden sm:col-span-2">
            <ErrorText>{action.error}</ErrorText>
          </div>
        </form>
      </LayerDialog.Body>
      <LayerDialog.Actions dismissLabel="Cancel">
        <LayerDialog.Action form={id} type="submit" loading={action.busy}>
          Save
        </LayerDialog.Action>
      </LayerDialog.Actions>
    </LayerDialog.Content>
  );
}

function Roles({ settings, reload }: TabProps) {
  const [selected, setSelected] = useState(settings.selected);
  const [roles, setRoles] = useState<Record<string, Role>>(settings.role_models);
  const action = useAction();
  const change = (id: string, role?: Role) => {
    const next = { ...roles };
    if (role) next[id] = role;
    else delete next[id];
    setRoles(next);
  };
  const providers = settings.providers.map((p) => ({ value: p.id, label: p.label }));
  return (
    <form
      className="grid gap-4"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await action.run(() => api("PUT", "/settings/roles", { selected, roles }))) await reload();
      }}
    >
      <Section title="Roles" about="The lead agent uses the main provider. Every other role does too, unless you choose a model for it.">
        <Select
          label="Main provider"
          className="max-w-sm"
          placeholder="None"
          value={selected}
          onChange={setSelected}
          options={[
            ...(settings.env_model ? [{ value: "", label: `${settings.env_model} (environment)` }] : []),
            ...settings.providers.map((p) => ({ value: p.id, label: [p.label, p.default_model].filter(Boolean).join(", ") })),
          ]}
        />
        <ul className="divide-y divide-kumo-hairline border-t border-kumo-hairline">
          {settings.roles
            .filter((r) => r.id !== "lead")
            .map((r) => {
              const own = roles[r.id];
              const provider = settings.providers.find((p) => p.id === own?.provider_id);
              return (
                <li key={r.id} className="grid gap-3 py-4 last:pb-0 md:grid-cols-[minmax(0,1fr)_12rem_14rem] md:items-center">
                  <div>
                    <h3 className="font-semibold capitalize">{r.id}</h3>
                    <p className="text-[13px] text-kumo-subtle">{r.function.replaceAll(" · ", ", ")}</p>
                  </div>
                  <Select
                    label={`Provider for ${r.id}`}
                    value={own?.provider_id ?? ""}
                    onChange={(id) => {
                      const p = settings.providers.find((x) => x.id === id);
                      change(r.id, p && { provider_id: p.id, model: p.default_model });
                    }}
                    options={[{ value: "", label: "Same as lead" }, ...providers]}
                  />
                  {own ? (
                    <ModelPicker
                      key={own.provider_id}
                      label={`Model for ${r.id}`}
                      required
                      models={provider?.models ?? []}
                      load={() => fetchModels(own.provider_id)}
                      value={own.model}
                      onChange={(model) => change(r.id, { ...own, model })}
                    />
                  ) : (
                    <span className="max-md:hidden" />
                  )}
                </li>
              );
            })}
        </ul>
      </Section>
      <SaveBar action={action} label="Save roles" />
    </form>
  );
}
