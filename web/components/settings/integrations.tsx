"use client";

import { Badge, Button } from "@cloudflare/kumo";
import { ArrowSquareOut, PlugsConnected } from "@phosphor-icons/react";
import { useState } from "react";
import type { TabProps } from "@/app/settings/page";
import { api, SAVED } from "@/lib/api";
import { ErrorText, SaveBar, Section, useAction } from "../ui";
import { Secret } from "./secret";

const tools = [
  { name: "net_exposure", keyless: true, text: "Open ports, products and known CVEs of one IP address." },
  { name: "shodan_lookup", text: "The full record of a host: services, versions, certificates and network owner." },
  { name: "shodan_search", text: "Finds exposed systems by product, certificate or page title. Uses query credits." },
];

export function Integrations({ settings, reload }: TabProps) {
  const [key, setKey] = useState(settings.engine.shodan_key ?? "");
  const [info, setInfo] = useState<{ plan: string; query_credits: number }>();
  const save = useAction();
  const test = useAction();
  const saved = !!settings.engine.shodan_key;
  const ready = saved || settings.shodan_env;
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!(await save.run(() => api("PUT", "/settings/engine", { ...settings.engine, shodan_key: key })))) return;
        setKey(key.trim() && SAVED);
        setInfo(undefined);
        await reload();
      }}
      className="grid gap-5"
    >
      <Section
        title="Shodan"
        about="Lets the recon agents look up what is already known about a target, without touching it."
        actions={
          <Badge appearance="dot" variant={ready ? "success" : "neutral"}>
            {saved ? "Key saved" : settings.shodan_env ? "Key from PARRIER_SHODAN_KEY" : "No key"}
          </Badge>
        }
      >
        <div className="grid justify-items-start gap-3">
          <div className="w-full max-w-xl">
            <Secret label="API key" hint="Sent to Shodan only. It is stored on this machine and never shown again. New runs use it." value={key} onChange={setKey} />
          </div>
          <a className="inline-flex items-center gap-1.5 underline underline-offset-3" href="https://account.shodan.io" target="_blank" rel="noreferrer">
            Get your key at account.shodan.io <ArrowSquareOut aria-hidden />
          </a>
        </div>
        {ready && (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" icon={PlugsConnected} loading={test.busy} onClick={() => test.run(async () => setInfo(await api("POST", "/settings/shodan/test", {})))}>
              Test the key
            </Button>
            <span role="status">{test.done && info && `Working. Plan ${info.plan || "unknown"}, ${info.query_credits} query credits left.`}</span>
            <ErrorText>{test.error}</ErrorText>
          </div>
        )}
        <div className="grid gap-2">
          <h3 className="font-semibold">What the agents get</h3>
          <ul className="divide-y divide-kumo-hairline">
            {tools.map((t) => (
              <li key={t.name} className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2.5 last:pb-0">
                <span className="w-32 shrink-0 font-mono text-[13px]">{t.name}</span>
                <span className="min-w-0 flex-1 basis-60 text-kumo-subtle">{t.text}</span>
                <span className={`text-[13px] ${t.keyless || ready ? "text-kumo-success" : "text-kumo-subtle"}`}>{t.keyless ? "Works without a key" : ready ? "Available" : "Needs a key"}</span>
              </li>
            ))}
          </ul>
        </div>
      </Section>
      <SaveBar action={save} />
    </form>
  );
}
