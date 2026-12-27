"use client";

import {
  Autocomplete, Badge, Banner, Button, Checkbox, Input as KInput, InputArea, LayerCard, LayerDialog, Radio, Select as KSelect, Switch,
} from "@cloudflare/kumo";
import { Check as Tick, Copy, WarningCircle } from "@phosphor-icons/react";
import { useCallback, useState, type ComponentProps, type InputHTMLAttributes, type ReactNode } from "react";
import { errorText, type RunState } from "@/lib/api";
import { useReveal } from "@/lib/motion";

/** A page: its parts marked data-reveal come in one after the other. */
export function Page({ title, about, actions, wide, children }: { title: string; about?: ReactNode; actions?: ReactNode; wide?: boolean; children: ReactNode }) {
  const ref = useReveal<HTMLDivElement>();
  return (
    <div ref={ref} className={`mx-auto grid w-full gap-6 p-4 md:p-8 ${wide ? "max-w-7xl" : "max-w-5xl"}`}>
      <header data-reveal className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold">{title}</h1>
          {about && <p className="max-w-[65ch] text-kumo-subtle">{about}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/** A titled group of settings on one card. */
export function Section({ title, about, actions, children }: { title: string; about?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <section data-reveal className="grid min-w-0 gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-0.5">
          <h2 className="text-lg font-semibold">{title}</h2>
          {about && <p className="max-w-[70ch] text-kumo-subtle">{about}</p>}
        </div>
        {actions}
      </div>
      <LayerCard className="grid gap-5 px-5 py-4">{children}</LayerCard>
    </section>
  );
}

export const Skeleton = ({ className }: { className: string }) => <div aria-busy className={`animate-pulse rounded-lg bg-kumo-recessed ${className}`} />;

/** A button that asks in a dialog before it acts. */
export function ConfirmButton({ title, about, confirm, onConfirm, children, ...p }: { title: string; about?: string; confirm: string; onConfirm: () => void } & Omit<ComponentProps<typeof Button>, "title" | "onClick">) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button {...({ size: "sm", variant: "secondary-destructive", ...p } as ComponentProps<typeof Button>)} onClick={() => setOpen(true)}>
        {children}
      </Button>
      <LayerDialog.Alert open={open} onOpenChange={setOpen}>
        <LayerDialog.Content size="sm">
          <LayerDialog.Title>{title}</LayerDialog.Title>
          <LayerDialog.Body>{about ?? "This cannot be undone."}</LayerDialog.Body>
          <LayerDialog.Actions dismissLabel="Cancel">
            <LayerDialog.Action
              variant="destructive"
              onClick={() => {
                setOpen(false);
                onConfirm();
              }}
            >
              {confirm}
            </LayerDialog.Action>
          </LayerDialog.Actions>
        </LayerDialog.Content>
      </LayerDialog.Alert>
    </>
  );
}

/** Missing where the browser gives no clipboard: it does over HTTPS or on this machine only. */
export function CopyButton({ text, className = "" }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  if (typeof navigator === "undefined" || !navigator.clipboard) return null;
  const copy = () =>
    navigator.clipboard.writeText(text).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  return <Button size="sm" shape="square" variant="ghost" icon={copied ? Tick : Copy} aria-label={copied ? "Copied" : "Copy"} className={`no-print ${className}`} onClick={copy} />;
}

type FieldProps = { label: string; hint?: ReactNode; className?: string };

export function Input({ label, hint, className, mono, ...p }: FieldProps & { mono?: boolean } & Omit<InputHTMLAttributes<HTMLInputElement>, "size">) {
  return (
    <div className={className}>
      <KInput label={label} description={hint} className={`w-full ${mono ? "font-mono text-[13px]" : ""}`} {...p} />
    </div>
  );
}

export function Textarea({ label, hint, mono, className, onChange, ...p }: FieldProps & { mono?: boolean; value: string; onChange: (v: string) => void; required?: boolean; spellCheck?: boolean; placeholder?: string }) {
  return (
    <div className={className}>
      <InputArea label={label} description={hint} autoResize minRows={3} maxRows={14} className={`w-full ${mono ? "font-mono text-[13px]" : ""}`} onValueChange={onChange} {...p} />
    </div>
  );
}

export type Option = { value: string; label: string };
export function Select({ label, hint, className, options, value, onChange, placeholder }: FieldProps & { options: Option[]; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div className={className}>
      <KSelect
        label={label}
        hideLabel={false}
        description={hint}
        placeholder={placeholder}
        className="w-full"
        items={options}
        value={options.some((o) => o.value === value) ? value : null}
        onValueChange={(v) => onChange((v as string | null) ?? "")}
      />
    </div>
  );
}

/** Free text with the provider's model list as suggestions. */
export function ModelInput({ label, hint, models, value, onChange, required }: FieldProps & { models: string[]; value: string; onChange: (v: string) => void; required?: boolean }) {
  if (!models.length) return <Input label={label} hint={hint} mono autoComplete="off" required={required} value={value} onChange={(e) => onChange(e.target.value)} />;
  return (
    <Autocomplete items={models} label={label} description={hint} value={value} onValueChange={(v) => onChange(String(v))} required={required}>
      <Autocomplete.InputGroup className="w-full" />
      <Autocomplete.Content>
        <Autocomplete.List>
          {(m: string) => (
            <Autocomplete.Item key={m} value={m}>
              <span className="font-mono text-[13px]">{m}</span>
            </Autocomplete.Item>
          )}
        </Autocomplete.List>
      </Autocomplete.Content>
    </Autocomplete>
  );
}

export function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-6">
      <div className="grid gap-0.5">
        <span className="font-medium">{label}</span>
        {hint && <span className="max-w-[60ch] text-kumo-subtle">{hint}</span>}
      </div>
      <Switch variant="neutral" aria-label={label} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

export function Checks({ legend, options, value, onChange }: { legend: string; options: Option[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <Checkbox.Group legend={legend} value={value} onValueChange={onChange}>
      {options.map((o) => (
        <Checkbox.Item key={o.value} value={o.value} label={o.label} />
      ))}
    </Checkbox.Group>
  );
}

/** A small set of exclusive choices, each with its consequence. */
export function Choices<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { value: T; label: string; hint?: string }[] }) {
  return (
    <Radio.Group legend={label} appearance="card" value={value} onValueChange={(v) => onChange(v as T)} className="[&>div]:grid [&>div]:gap-2 sm:[&>div]:auto-cols-fr sm:[&>div]:grid-flow-col">
      {options.map((o) => (
        <Radio.Item key={o.value} value={o.value} label={o.label} description={o.hint} />
      ))}
    </Radio.Group>
  );
}

export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? (
    <div role="alert">
      <Banner variant="error" size="sm" icon={<WarningCircle weight="fill" />} description={children} />
    </div>
  ) : null;
}

/** Runs one request at a time and keeps its error for the form that asked. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const run = useCallback(async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    setDone(false);
    try {
      await f();
      setDone(true);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, done, run };
}

export function SaveBar({ action, label = "Save", children }: { action: ReturnType<typeof useAction>; label?: string; children?: ReactNode }) {
  return (
    <div data-reveal className="grid gap-3">
      <ErrorText>{action.error}</ErrorText>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" loading={action.busy}>
          {label}
        </Button>
        {children}
        <span role="status" className="flex items-center gap-1.5 text-kumo-success">
          {action.done && (
            <>
              <Tick weight="bold" aria-hidden /> Saved
            </>
          )}
        </span>
      </div>
    </div>
  );
}

const severityClass: Record<string, string> = { critical: "text-critical", high: "text-high", medium: "text-medium", low: "text-low" };
export const severityColor = (s?: string) => severityClass[(s ?? "").toLowerCase()] ?? "text-informational";

export function Severity({ level, count }: { level?: string; count?: number }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-md bg-current/10 px-1.5 text-[13px] leading-5 font-medium whitespace-nowrap ${severityColor(level)}`}>
      {count !== undefined && <span className="font-mono">{count}</span>}
      <span className="capitalize">{(level ?? "").toLowerCase()}</span>
    </span>
  );
}

const states: Record<RunState, [string, "success" | "warning" | "error" | "neutral"]> = {
  waiting: ["Needs approval", "warning"],
  running: ["Running", "success"],
  starting: ["Starting", "neutral"],
  paused: ["Paused", "warning"],
  queued: ["Queued", "neutral"],
  finished: ["Finished", "neutral"],
  dead: ["Died", "error"],
  failed: ["Did not start", "error"],
};
const outcomes: Record<string, string> = {
  seized: "Stopped", stopped: "Stopped", budget_cap: "Budget reached", max_turns: "Turn limit", text_only_stop: "Stopped early", exited_error: "Error",
};
export const stateText = (state: RunState, outcome?: string) => (state === "finished" ? (outcomes[outcome ?? ""] ?? "Finished") : states[state][0]);
export function StateLabel({ state, outcome }: { state: RunState; outcome?: string }) {
  return (
    <Badge appearance="dot" variant={outcome === "exited_error" && state === "finished" ? "error" : states[state][1]}>
      {stateText(state, outcome)}
    </Badge>
  );
}

export const money = (v: number, known = true) => (known || v > 0 ? `${known ? "" : "over "}$${v.toFixed(2)}` : "No price set");

export function duration(ms: number) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "under 1 min";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

export const when = (ms?: number) =>
  ms ? new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
