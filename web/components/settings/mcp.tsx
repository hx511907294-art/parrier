"use client";

import { Badge, Button, Empty, LayerDialog, Switch } from "@cloudflare/kumo";
import { Plugs, PencilSimple, Plus, Trash } from "@phosphor-icons/react";
import { useId, useState } from "react";
import type { TabProps } from "@/app/settings/page";
import { api, type MCPServer } from "@/lib/api";
import { ConfirmButton, CopyButton, ErrorText, Input, Section, Select, Textarea, Toggle, useAction } from "../ui";

const path = (name: string) => "/settings/mcp/" + encodeURIComponent(name);

export function MCPServers({ settings, reload }: TabProps) {
  // The dialog keeps its last content while it closes.
  const [editing, setEditing] = useState<{ server?: MCPServer; round: number }>({ round: 0 });
  const [open, setOpen] = useState(false);
  const edit = (server?: MCPServer) => {
    setEditing((e) => ({ server, round: e.round + 1 }));
    setOpen(true);
  };
  const servers = settings.mcp_servers ?? [];
  return (
    <div className="grid gap-8">
      <Section
        title="MCP servers"
        about="Tools the agents connect to. Switched on servers are ticked for new runs, and every server a run uses must be used by the agents before the scan can finish."
        actions={
          <Button icon={Plus} variant={servers.length ? "secondary" : "primary"} onClick={() => edit()}>
            Add server
          </Button>
        }
      >
        {servers.length ? (
          <ul className="divide-y divide-kumo-hairline">
            {servers.map((s) => (
              <ServerRow key={s.name} server={s} reload={reload} onEdit={() => edit(s)} />
            ))}
          </ul>
        ) : (
          <Empty size="sm" icon={<Plugs size={32} className="text-kumo-subtle" />} title="No MCP servers" description="Add a command or an address that speaks MCP, and the agents get its tools." />
        )}
      </Section>
      <LayerDialog.Root open={open} onOpenChange={setOpen}>
        <ServerForm
          key={editing.round}
          server={editing.server}
          onDone={async () => {
            await reload();
            setOpen(false);
          }}
        />
      </LayerDialog.Root>
    </div>
  );
}

function ServerRow({ server: s, reload, onEdit }: { server: MCPServer; reload: () => Promise<void>; onEdit: () => void }) {
  const action = useAction();
  return (
    <li className="grid gap-2 py-4 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="grid min-w-0 flex-1 basis-56">
          <h3 className="flex flex-wrap items-center gap-2 font-mono text-[13px] font-semibold">
            {s.name}
            <Badge variant="secondary">{s.transport === "http" ? "HTTP" : "Command"}</Badge>
          </h3>
          <span className="truncate text-[13px] text-kumo-subtle">{s.description.split("\n")[0]}</span>
        </div>
        <Switch
          variant="neutral"
          aria-label={`Tick ${s.name} for new runs`}
          checked={!!s.enabled}
          disabled={action.busy}
          onCheckedChange={(enabled) => action.run(() => api("PUT", path(s.name) + "/enabled", { enabled }).then(reload))}
        />
        <div className="flex gap-2">
          <Button size="sm" icon={PencilSimple} onClick={onEdit}>
            Edit
          </Button>
          <ConfirmButton
            title={`Delete ${s.name}?`}
            about="Its settings and secrets are removed from this machine. Runs in progress keep it until they end."
            confirm="Delete server"
            disabled={action.busy}
            onConfirm={() => action.run(() => api("DELETE", path(s.name)).then(reload))}
          >
            Delete
          </ConfirmButton>
        </div>
      </div>
      <TestButton name={s.name} />
      <ErrorText>{action.error}</ErrorText>
    </li>
  );
}

/** Tests the saved server. A tool name, when clicked, is handed to onPick. */
function TestButton({ name, onPick }: { name: string; onPick?: (tool: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ tools?: string[]; error?: string }>();
  const test = async () => {
    setBusy(true);
    setResult(undefined);
    setResult(await api<{ tools?: string[]; error?: string }>("POST", path(name) + "/test", {}).catch((e: Error) => ({ error: e.message })));
    setBusy(false);
  };
  return (
    <div className="grid justify-items-start gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" variant="secondary" loading={busy} onClick={test}>
          Test
        </Button>
        {busy && <span className="text-[13px] text-kumo-subtle">Starting the server and listing its tools. This can take up to a minute.</span>}
      </div>
      {result?.error && <ErrorText>{result.error}</ErrorText>}
      {result?.tools &&
        (result.tools.length ? (
          <div className="grid gap-1.5">
            <span className="flex items-center gap-1 text-[13px] text-kumo-subtle">
              {result.tools.length} {result.tools.length === 1 ? "tool" : "tools"}
              {onPick ? ", click one to allow it." : "."}
              {!onPick && <CopyButton text={result.tools.join(", ")} />}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {result.tools.map((t) =>
                onPick ? (
                  <Button key={t} size="xs" variant="secondary" className="font-mono" onClick={() => onPick(t)}>
                    {t}
                  </Button>
                ) : (
                  <Badge key={t} variant="outline" className="font-mono">
                    {t}
                  </Badge>
                ),
              )}
            </div>
          </div>
        ) : (
          <span className="text-[13px] text-kumo-subtle">It works, but lists no tools.</span>
        ))}
    </div>
  );
}

/** A key and its value. saved is the masked value the server holds for that key. */
type Pair = { key: string; value: string; saved?: string };
const toPairs = (m?: Record<string, string>): Pair[] => Object.entries(m ?? {}).map(([key, saved]) => ({ key, value: "", saved }));
// An empty value for a saved key keeps the stored secret; the masked value is never sent back.
const fromPairs = (rows: Pair[]) => Object.fromEntries(rows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));
const list = (s: string, sep: RegExp) => s.split(sep).map((x) => x.trim()).filter(Boolean);

function ServerForm({ server, onDone }: { server?: MCPServer; onDone: () => Promise<void> }) {
  const [form, setForm] = useState({
    name: server?.name ?? "", description: server?.description ?? "", transport: server?.transport ?? "stdio",
    command: server?.command ?? "", args: (server?.args ?? []).join("\n"), url: server?.url ?? "",
    allowed: (server?.allowed_tools ?? []).join(", "), timeout: server?.call_timeout_seconds ?? 0, enabled: false,
  });
  const [env, setEnv] = useState(toPairs(server?.env));
  const [headers, setHeaders] = useState(toPairs(server?.headers));
  const action = useAction();
  const set = (change: Partial<typeof form>) => setForm({ ...form, ...change });
  const stdio = form.transport === "stdio";
  const moved = !!server && server.transport === "http" && form.url !== (server.url ?? "");
  const id = useId();

  const submit = async () => {
    const body: MCPServer = {
      name: form.name.trim(), description: form.description, transport: form.transport,
      ...(stdio ? { command: form.command.trim(), args: list(form.args, /\n/), env: fromPairs(env) } : { url: form.url.trim(), headers: fromPairs(headers) }),
      allowed_tools: list(form.allowed, /,/), call_timeout_seconds: form.timeout,
    };
    const ok = await action.run(() => (server ? api("PUT", path(server.name), body) : api("POST", "/settings/mcp", { ...body, enabled: form.enabled })));
    if (ok) await onDone();
  };

  return (
    <LayerDialog.Content size="lg">
      <LayerDialog.Title>{server ? `Edit ${server.name}` : "Add MCP server"}</LayerDialog.Title>
      <LayerDialog.Description>Secrets are stored on this machine and never shown again.</LayerDialog.Description>
      <LayerDialog.Body>
        <form
          id={id}
          className="grid gap-5 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Input
            label="Name"
            mono
            required
            maxLength={32}
            pattern="[a-z0-9_\-]{1,32}"
            autoCapitalize="none"
            spellCheck={false}
            value={form.name}
            onChange={(e) => set({ name: e.target.value })}
            hint="Lowercase letters, digits, - and _. Tools are named mcp_<name>__<tool>."
          />
          <Select
            label="Connection"
            value={form.transport}
            onChange={(t) => set({ transport: t as MCPServer["transport"] })}
            options={[
              { value: "stdio", label: "Command, run in the sandbox" },
              { value: "http", label: "HTTP address" },
            ]}
          />
          <Textarea
            label="What it is for"
            className="sm:col-span-2"
            required
            maxLength={1000}
            value={form.description}
            onChange={(description) => set({ description })}
            hint={`The agents read this to decide when to use it. ${form.description.length}/1000`}
          />
          {stdio ? (
            <>
              <Input label="Command" className="sm:col-span-2" mono required spellCheck={false} value={form.command} onChange={(e) => set({ command: e.target.value })} hint="For example npx." />
              <Textarea label="Arguments" className="sm:col-span-2" mono spellCheck={false} value={form.args} onChange={(args) => set({ args })} hint="One per line." />
              <Pairs legend="Environment variables" rows={env} onChange={setEnv} moved={false} />
            </>
          ) : (
            <>
              <Input label="Address" className="sm:col-span-2" type="url" mono required value={form.url} onChange={(e) => set({ url: e.target.value })} hint="For example https://mcp.example.com/mcp" />
              <Pairs legend="Headers" rows={headers} onChange={setHeaders} moved={moved} />
            </>
          )}
          <Input
            label="Allowed tools"
            mono
            spellCheck={false}
            value={form.allowed}
            onChange={(e) => set({ allowed: e.target.value })}
            hint="Separated by commas. Empty allows every tool."
          />
          <Input
            label="Call timeout in seconds"
            type="number"
            min={0}
            step={1}
            value={form.timeout || ""}
            onChange={(e) => set({ timeout: Number(e.target.value) })}
            hint="Empty uses 60."
          />
          {server ? (
            <div className="sm:col-span-2">
              <TestButton name={server.name} onPick={(t) => set({ allowed: [...new Set([...list(form.allowed, /,/), t])].join(", ") })} />
              <p className="mt-1 text-[13px] text-kumo-subtle">Tests the saved settings, not unsaved changes.</p>
            </div>
          ) : (
            <div className="sm:col-span-2">
              <Toggle label="Tick it for new runs" hint="You can change this later in the list." checked={form.enabled} onChange={(enabled) => set({ enabled })} />
            </div>
          )}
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

/** Key and value rows. A saved value is kept while its field stays empty. */
function Pairs({ legend, rows, onChange, moved }: { legend: string; rows: Pair[]; onChange: (rows: Pair[]) => void; moved: boolean }) {
  const change = (i: number, p: Partial<Pair>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <fieldset className="grid gap-3 sm:col-span-2">
      <legend className="mb-1.5 font-medium">{legend}</legend>
      {rows.map((r, i) => (
        <div key={i} className="grid items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_auto]">
          <Input label="Name" mono required spellCheck={false} value={r.key} disabled={!!r.saved} onChange={(e) => change(i, { key: e.target.value })} />
          <Input
            label="Value"
            type="password"
            mono
            autoComplete="off"
            required={!!r.saved && moved}
            placeholder={r.saved && !moved ? r.saved : ""}
            value={r.value}
            onChange={(e) => change(i, { value: e.target.value })}
            hint={r.saved ? (moved ? "A new address needs the value again." : "Leave empty to keep it.") : undefined}
          />
          <Button className="sm:mt-7" variant="ghost" shape="square" icon={Trash} aria-label={`Remove ${r.key || "row"}`} onClick={() => onChange(rows.filter((_, j) => j !== i))} />
        </div>
      ))}
      <div>
        <Button size="sm" variant="secondary" icon={Plus} onClick={() => onChange([...rows, { key: "", value: "" }])}>
          Add
        </Button>
      </div>
    </fieldset>
  );
}
