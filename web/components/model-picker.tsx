"use client";

import { Button, Combobox } from "@cloudflare/kumo";
import { ArrowsClockwise } from "@phosphor-icons/react";
import { useState, type ReactNode } from "react";
import { api, type ModelList } from "@/lib/api";
import { matches, offered } from "@/lib/models";
import { ErrorText, useAction } from "./ui";

export const providerPath = (id: string) => "/settings/providers/" + encodeURIComponent(id);
/** Asks a saved provider for its models; the server keeps the answer. */
export const fetchModels = (id: string) => api<ModelList>("POST", providerPath(id) + "/models", {});

/**
 * Chooses a model from the provider's list, which it loads when it has none.
 * Give it a key that names the provider, so one provider's list never shows for another.
 */
export function ModelPicker({ label, hint, className, models, load, value, onChange, required, disabled }: {
  label: string; hint?: ReactNode; className?: string; models: string[]; load: () => Promise<ModelList>;
  value: string; onChange: (model: string) => void; required?: boolean; disabled?: boolean;
}) {
  const [fetched, setFetched] = useState<ModelList>();
  const [query, setQuery] = useState("");
  const action = useAction();
  const list = fetched?.models ?? models;
  const refresh = () => action.run(async () => setFetched(await load()));

  return (
    <div className={className}>
      <Combobox
        label={label}
        description={hint}
        required={required}
        autoHighlight
        disabled={disabled}
        items={offered(list, query)}
        filter={(id: string, q: string) => matches(id, q)}
        value={value || null}
        onValueChange={(v) => v && onChange(v as string)}
        inputValue={query}
        onInputValueChange={(q) => setQuery(q)}
        onOpenChange={(open) => {
          setQuery("");
          if (open && !list.length && !action.busy) refresh();
        }}
      >
        <Combobox.TriggerValue className="w-full font-mono text-[13px]" placeholder="Choose a model">
          {(v: string | null) => <span className="truncate">{v || "Choose a model"}</span>}
        </Combobox.TriggerValue>
        <Combobox.Content className="w-(--anchor-width) min-w-72">
          <Combobox.Input placeholder="Search, or type a model id" aria-label="Search models" />
          <Combobox.Empty>{action.busy ? "Asking the provider for its models." : list.length ? "No model matches." : "Type a model id to use it."}</Combobox.Empty>
          <Combobox.List>
            {(id: string) => (
              <Combobox.Item key={id} value={id}>
                <span className="font-mono text-[13px] [overflow-wrap:anywhere]">{list.includes(id) ? id : `Use "${id}"`}</span>
              </Combobox.Item>
            )}
          </Combobox.List>
          <div className="mt-1.5 grid shrink-0 gap-2 border-t border-kumo-hairline px-3 pt-1.5">
            <ErrorText>{action.error}</ErrorText>
            <div className="flex items-center justify-between gap-3 text-[13px] text-kumo-subtle">
              <span role="status">
                {fetched?.source === "curated" ? "Built-in list: the provider gave none." : `${list.length} ${list.length === 1 ? "model" : "models"}`}
              </span>
              <Button size="sm" variant="ghost" icon={ArrowsClockwise} loading={action.busy} onClick={refresh}>
                Refresh
              </Button>
            </div>
          </div>
        </Combobox.Content>
      </Combobox>
    </div>
  );
}
