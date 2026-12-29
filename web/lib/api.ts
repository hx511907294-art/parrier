export type Severity = "critical" | "high" | "medium" | "low" | "informational";
export const severities: Severity[] = ["critical", "high", "medium", "low", "informational"];
/** 0 is the worst; anything unknown comes last. */
export const severityRank = (s = "") => (severities.indexOf(s as Severity) + severities.length + 1) % (severities.length + 1);

export type AgentRow = { name: string; role: string; model?: string; parent?: string; status: string; tool?: string; calls: number };
export type Pending = {
  id: string; agent: string; tool: string; args?: Record<string, unknown>; text: string; options?: string[]; default?: string;
  risk?: string; reason?: string; deadline_ms?: number;
};
export type RunState = "queued" | "starting" | "running" | "waiting" | "paused" | "finished" | "dead" | "failed";
export type Run = {
  name: string; target: string; mode: string; model?: string; state: RunState; outcome?: string; error?: string;
  cost: number; cap?: number; cost_known: boolean; findings: Partial<Record<string, number>>; leads: number;
  agents: AgentRow[]; pending: Pending[]; started_ms?: number; updated_ms?: number; owned: boolean; resumable: boolean;
};
export type Role = { provider_id: string; model: string };
export type Launch = {
  target: string; app?: string; instruction?: string; scan_mode: string; budget: number; max_turns?: number;
  auto: boolean; stop_when_done: boolean; coverage: string; privacy: boolean; posture: string;
  provider: string; model?: string; roles?: Record<string, Role>;
  /** Exactly these MCP servers; null (old runs) means every enabled one. */
  mcp?: string[] | null;
};
/** Missing fields are empty: the server omits them. Env and header values come back masked. */
export type MCPServer = {
  name: string; description: string; enabled?: boolean; transport: "stdio" | "http";
  command?: string; args?: string[]; env?: Record<string, string>;
  url?: string; headers?: Record<string, string>; allowed_tools?: string[]; call_timeout_seconds?: number;
};
export type Prices = { input_mtok?: number; cached_input_mtok?: number; output_mtok?: number };
export type Provider = {
  id: string; label: string; protocol: string; base_url: string; key: string; models: string[];
  model_source: string; default_model: string; prices: Prices | null;
};
export type ModelList = { models: string[]; source: string };
export type Proxy = {
  id: string; url: string; healthy: boolean; tested: boolean; last_error?: string; latency_ms?: number;
  exit_ip?: string; geo?: string; last_checked?: string; uses?: number; failures?: number;
};
export type Notify = {
  discord: string; slack: string; telegram_token: string; telegram_chat: string;
  kinds: string[]; min_severity: string; details: boolean;
};
export type Remote = { allowed_hosts: string[]; mode: string; token: string; hostname: string };
export type Login = { at: number; ip: string; via: "tunnel" | "direct"; agent?: string };
export type Engine = {
  target_allow?: string; target_bans?: string; max_turns?: number; max_agents?: number; sandbox_image?: string;
  reasoning_effort?: string; posture: string; privacy: boolean; shodan_key?: string;
};
export type Settings = {
  selected: string; providers: Provider[];
  templates: { name: string; protocol: string; base_url: string; anthropic_url?: string }[];
  env_model: string; roles: { id: string; function: string }[]; role_models: Record<string, Role>;
  engine: Engine; proxies: Proxy[]; proxy_mode: string; proxy_error: string;
  notify: Notify; notify_errors: Record<string, string>;
  remote: Remote; tunnel: { available: boolean; state: "off" | "connecting" | "on" | "failed"; url?: string; error?: string };
  logins: Login[]; apps: string[]; mcp_servers: MCPServer[]; shodan_env: boolean;
};
export type Notice = { id: number; kind: string; run: string; title: string; detail?: string; severity?: string; read: boolean };

/** A secret the server holds. Sending it back unchanged keeps the secret. */
export const SAVED = "saved";

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Fired when the session ends, so the shell can show the login screen. */
export const LOGGED_OUT = "parrier:logged-out";

export async function api<T = unknown>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch("/api" + path, { method, signal, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError(0, "The dashboard server does not answer.");
  }
  if (res.status === 401 && path !== "/login" && path !== "/setup" && path !== "/password") window.dispatchEvent(new Event(LOGGED_OUT));
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, sentence(data?.error ?? `The server answered ${res.status}.`));
  return data as T;
}

const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1) + (/[.!?)]$/.test(s) ? "" : ".");

export const runPath = (name: string) => "/runs/" + encodeURIComponent(name);
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export const runPage = (name: string) => "/run?name=" + encodeURIComponent(name);
export const isLive = (r: Run) => ["running", "waiting", "paused", "starting"].includes(r.state);

export const settingsTabs = [
  { id: "models", label: "Models" },
  { id: "engine", label: "Scans" },
  { id: "proxies", label: "Proxies" },
  { id: "mcp", label: "MCP servers" },
  { id: "integrations", label: "Integrations" },
  { id: "notifications", label: "Notifications" },
  { id: "remote", label: "Remote access" },
  { id: "password", label: "Password" },
];
