"use client";

import { Badge, Button, LayerCard } from "@cloudflare/kumo";
import { HandPalm, Question } from "@phosphor-icons/react";
import Link from "next/link";
import { useRef } from "react";
import { api, runPage, runPath, type Pending, type Run } from "@/lib/api";
import { gsap, still, useGSAP } from "@/lib/motion";
import { Fields } from "./fields";
import { useLive } from "./shell";
import { ErrorText, useAction } from "./ui";

/** One open approval or question, with everything needed to answer it. */
export function PendingCard({ run, item, showRun, wide }: { run: Run; item: Pending; showRun?: boolean; wide?: boolean }) {
  const { refresh } = useLive();
  const action = useAction();
  const card = useRef<HTMLDivElement>(null);
  const question = !!item.options?.length;
  const args = Object.entries(item.args ?? {});
  // One plain argument, such as a command, reads better without its name.
  const body = !args.length ? item.text : args.length === 1 && typeof args[0][1] === "string" ? args[0][1] : undefined;
  const send = (decision: string, scope = "once") =>
    action.run(() => api("POST", runPath(run.name) + "/control", { type: "decision", id: item.id, decision, scope })).then((ok) => ok && refresh());

  // It asks for attention once, when it arrives.
  useGSAP(() => {
    if (!still()) gsap.from(card.current, { y: -12, opacity: 0, duration: 0.5, ease: "back.out(1.6)", clearProps: "transform,opacity" });
  });

  return (
    <div ref={card}>
      <LayerCard className={`grid gap-3 px-5 py-4 ring-medium/50! ${wide ? "items-center gap-x-6 lg:grid-cols-[minmax(0,1fr)_auto]" : ""}`}>
        <div className="grid min-w-0 gap-3">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h3 className="flex items-center gap-2 font-semibold">
            {question ? <Question size={18} className="text-medium" aria-hidden /> : <HandPalm size={18} className="text-medium" aria-hidden />}
            {item.agent} {question ? "asks a question" : `wants to run ${item.tool}`}
          </h3>
          {item.risk && <Badge variant="warning">Risk: {item.risk}</Badge>}
          {showRun && (
            <Link className="ml-auto max-w-full truncate text-kumo-subtle underline underline-offset-3 hover:text-kumo-default" href={runPage(run.name)}>
              {run.target}
            </Link>
          )}
        </header>
        {body && (question ? <p>{body}</p> : <pre className="max-h-48 overflow-auto rounded-lg bg-kumo-recessed p-3 font-mono text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere]">{body}</pre>)}
        {body === undefined && args.length > 0 && (
          <div className="max-h-64 overflow-auto rounded-lg bg-kumo-recessed p-3 text-[13px]">
            <Fields data={item.args} />
          </div>
        )}
        {item.reason && <p className="text-kumo-subtle">{item.reason}</p>}
        </div>
        {run.owned ? (
          <div className="flex flex-wrap gap-2">
            {question ? (
              item.options!.map((o) => (
                <Button key={o} size="sm" variant={o === item.default ? "primary" : "secondary"} disabled={action.busy} onClick={() => send(o)} className="h-auto min-h-6.5 shrink! py-1 text-left whitespace-normal">
                  {o}
                </Button>
              ))
            ) : (
              <>
                <Button size="sm" variant="primary" disabled={action.busy} onClick={() => send("approve")}>
                  Approve
                </Button>
                <Button size="sm" disabled={action.busy} onClick={() => send("approve", "session")} title={`Do not ask again for ${item.tool} in this run`}>
                  Approve for this run
                </Button>
                <Button size="sm" variant="ghost" disabled={action.busy} onClick={() => send("deny")}>
                  Deny
                </Button>
              </>
            )}
          </div>
        ) : (
          <p className={`text-kumo-subtle ${wide ? "lg:max-w-52" : ""}`}>Answer it in the console that started this run.</p>
        )}
        <ErrorText>{action.error}</ErrorText>
      </LayerCard>
    </div>
  );
}
