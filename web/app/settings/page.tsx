"use client";

import { Button, Tabs } from "@cloudflare/kumo";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { Notifications } from "@/components/settings/channels";
import { EngineForm, Password } from "@/components/settings/engine";
import { Integrations } from "@/components/settings/integrations";
import { MCPServers } from "@/components/settings/mcp";
import { Models } from "@/components/settings/models";
import { Proxies } from "@/components/settings/proxies";
import { RemoteAccess } from "@/components/settings/remote";
import { ErrorText, Page, Skeleton } from "@/components/ui";
import { api, errorText, settingsTabs, type Settings } from "@/lib/api";
import { useReveal } from "@/lib/motion";

export type TabProps = { settings: Settings; reload: () => Promise<void> };

const views: Record<string, (p: TabProps) => ReactNode> = { models: Models, engine: EngineForm, proxies: Proxies, mcp: MCPServers, integrations: Integrations, notifications: Notifications, remote: RemoteAccess, password: Password };

export default function Route() {
  return (
    <Suspense>
      <SettingsPage />
    </Suspense>
  );
}

function SettingsPage() {
  const wanted = useSearchParams().get("tab") ?? "";
  const tab = views[wanted] ? wanted : "models";
  const router = useRouter();
  const [settings, setSettings] = useState<Settings>();
  const [error, setError] = useState("");
  const reload = useCallback(
    () =>
      api<Settings>("GET", "/settings").then(
        (s) => {
          setSettings(s);
          setError("");
        },
        (e) => setError(errorText(e)),
      ),
    [],
  );
  useEffect(() => {
    reload();
  }, [reload]);

  return (
    <Page title="Settings">
      <div data-reveal className="min-w-0 overflow-x-auto">
        <Tabs variant="underline" value={tab} onValueChange={(t) => router.replace(`/settings?tab=${t}`)} tabs={settingsTabs.map((t) => ({ value: t.id, label: t.label }))} />
      </div>
      {error && (
        <div className="grid justify-items-start gap-3">
          <ErrorText>{error}</ErrorText>
          <Button onClick={reload}>Try again</Button>
        </div>
      )}
      {settings ? <View key={tab} tab={tab} settings={settings} reload={reload} /> : !error && <Skeleton className="h-64" />}
    </Page>
  );
}

function View({ tab, ...p }: TabProps & { tab: string }) {
  const ref = useReveal<HTMLDivElement>();
  const Tab = views[tab];
  return (
    <div ref={ref} className="min-w-0">
      <Tab {...p} />
    </div>
  );
}
