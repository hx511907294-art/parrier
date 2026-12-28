"use client";

import { Button } from "@cloudflare/kumo";
import { CaretRight, Check, Stop, Warning } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { api, runPath, type AgentRow, type Run } from "@/lib/api";
import { agentFins } from "@/lib/fins";
import { argLine, lastCalls, tree, type RunView } from "@/lib/run";
import { Fins } from "./stage";
import { ConfirmButton, ErrorText, useAction } from "./ui";

/** Everyone at work, each with its fin and what it does now. Pick one to see only its activity. */
export function Agents({ run, view, selected, onSelect }: { run: Run; view: RunView; selected?: string; onSelect: (a?: string) => void }) {
  const cells = useRef<HTMLUListElement>(null);
  const [showEnded, setShowEnded] = useState(false);
  const rows = tree(run.agents);
  const working = rows.filter((r) => r.agent.status === "running");
  const ended = rows.filter((r) => r.agent.status !== "running");
  const last = lastCalls(view.entries);

  const now = (a: AgentRow): [string, string] => {
    if (run.pending.some((p) => p.agent === a.name)) return ["Waiting for you", "text-medium"];
    if (run.state === "paused") return ["Paused", "text-kumo-subtle"];
    const call = last[a.name];
    if (call && call.ok === undefined && !call.cut) return [argLine(call.args) || (call.tool ?? ""), "font-mono text-[12px] text-kumo-subtle"];
    return ["Thinking", "text-kumo-subtle"];
  };

  return (
    <section aria-label="Agents" className="grid gap-1">
      <div className="flex min-h-7 items-center justify-between gap-2 px-2">
        <h2 className="font-semibold">
          Agents <span className="ml-1 font-mono text-[13px] font-normal text-kumo-subtle">{working.length || ""}</span>
        </h2>
        {selected && (
          <Button size="xs" variant="ghost" onClick={() => onSelect(undefined)}>
            Show all
          </Button>
        )}
      </div>
      {rows.length === 0 && <p className="px-2 text-kumo-subtle">The lead agent is getting ready.</p>}
      {/* A row that scrolls sideways on small screens, a list beside the activity on large ones. */}
      <div className="max-lg:overflow-x-auto">
        <ul ref={cells} className="relative flex gap-1 max-lg:w-max lg:grid">
          {working.map(({ agent: a, depth }) => {
            const [text, look] = now(a);
            const on = a.name === selected;
            return (
              <li key={a.name} className={`flex items-center rounded-lg hover:bg-kumo-tint max-lg:w-48 ${on ? "bg-kumo-tint" : ""}`}>
                <button aria-pressed={on} onClick={() => onSelect(on ? undefined : a.name)} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg py-0.5 pr-2 text-left lg:pl-(--indent)" style={{ "--indent": `${Math.max(0, Math.min(depth, 3) - 1) * 14}px` } as React.CSSProperties}>
                  <span aria-hidden data-fin={a.name} className="size-14 shrink-0" />
                  <span className="grid min-w-0 flex-1">
                    <span className="flex items-baseline gap-2">
                      <span className="min-w-0 flex-1 truncate font-medium">{a.name}</span>
                      {view.usage[a.name] && <span className="font-mono text-[12px] text-kumo-subtle">${view.usage[a.name].cost.toFixed(2)}</span>}
                    </span>
                    <span title={text} className={`truncate text-[13px] ${look}`}>
                      {text}
                    </span>
                  </span>
                </button>
                {on && a.name !== "lead" && run.owned && <StopAgent run={run} agent={a.name} />}
              </li>
            );
          })}
          <li aria-hidden className="contents">
            <Fins fins={agentFins(run)} cells={cells} />
          </li>
        </ul>
      </div>
      {ended.length > 0 && (
        <div>
          <button aria-expanded={showEnded} onClick={() => setShowEnded(!showEnded)} className="flex min-h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-kumo-subtle hover:bg-kumo-tint">
            <CaretRight aria-hidden size={12} className={`transition-transform ${showEnded ? "rotate-90" : ""}`} />
            {ended.length} ended
          </button>
          {showEnded && (
            <ul>
              {ended.map(({ agent: a }) => (
                <li key={a.name}>
                  <button
                    aria-pressed={a.name === selected}
                    onClick={() => onSelect(a.name === selected ? undefined : a.name)}
                    className={`flex min-h-8 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-kumo-tint ${a.name === selected ? "bg-kumo-tint" : ""}`}
                  >
                    {a.status === "failed" ? <Warning size={14} className="text-kumo-danger" aria-hidden /> : <Check size={14} className="text-kumo-subtle" aria-hidden />}
                    <span className="min-w-0 flex-1 truncate">{a.name}</span>
                    <span className="text-[13px] text-kumo-subtle">{a.status.replaceAll("_", " ")}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function StopAgent({ run, agent }: { run: Run; agent: string }) {
  const action = useAction();
  return (
    <span className="pr-1">
      <ConfirmButton
        size="xs"
        icon={Stop}
        aria-label={`Stop ${agent}`}
        title={`Stop ${agent}?`}
        about="The lead agent continues without it."
        confirm="Stop agent"
        disabled={action.busy}
        onConfirm={() => action.run(() => api("POST", runPath(run.name) + "/control", { type: "stop_agent", agent }))}
      >
        Stop
      </ConfirmButton>
      <ErrorText>{action.error}</ErrorText>
    </span>
  );
}
