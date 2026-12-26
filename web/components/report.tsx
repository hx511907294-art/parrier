"use client";

import { Button, DropdownMenu, Empty } from "@cloudflare/kumo";
import { DownloadSimple, FileText, Printer } from "@phosphor-icons/react";
import { Children, useEffect, useMemo, useState, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMdx from "remark-mdx";
import { api, errorText, runPath, type Run } from "@/lib/api";
import { safeLink, safeMdx, usesMdx } from "@/lib/mdx";
import { ErrorText, Select, Severity, Skeleton } from "./ui";

type Props = { children?: ReactNode; type?: string; title?: string; level?: string; id?: string; severity?: string; cvss?: string; endpoint?: string };
const tones: Record<string, string> = { warning: "border-medium", danger: "border-critical", success: "border-kumo-success" };

// Keys ending in "-block" are the components of lib/mdx.ts.
const parts = {
  a: ({ href, children }) => {
    const to = safeLink(href);
    return to ? (
      <a href={to} {...(to.startsWith("#") ? {} : { target: "_blank", rel: "noopener noreferrer nofollow" })}>
        {children}
      </a>
    ) : (
      <>{children}</>
    );
  },
  img: ({ alt }) => <em>[image{alt ? `: ${alt}` : ""}]</em>, // loading one would call out from the operator's browser
  table: ({ children }) => (
    <div className="table" tabIndex={0}>
      <table>{children}</table>
    </div>
  ),
  td: ({ children }) => {
    const text = Children.toArray(children).join("");
    return <td>{/^(critical|high|medium|low|informational)$/i.test(text) ? <Severity level={text} /> : children}</td>;
  },
  "callout-block": ({ type = "", title, children }: Props) => (
    <aside className={`rounded-lg border bg-kumo-base p-4 ${tones[type] ?? "border-kumo-line"}`}>
      {title && <p className="font-semibold">{title}</p>}
      {children}
    </aside>
  ),
  "severity-block": ({ level }: Props) => <Severity level={level} />,
  "finding-block": ({ id, title, severity, cvss, endpoint, children }: Props) => (
    <section className="grid gap-2 rounded-lg border border-kumo-line bg-kumo-base p-4">
      <h3 className="!mt-0">{title}</h3>
      <p className="flex flex-wrap gap-x-4 text-[13px] text-kumo-subtle">
        <Severity level={severity} />
        {cvss && <span>CVSS {cvss}</span>}
        {id && <span className="font-mono">{id}</span>}
        {endpoint && <span className="font-mono">{endpoint}</span>}
      </p>
      {children}
    </section>
  ),
  "evidence-block": ({ title, children }: Props) => (
    <details className="rounded-lg border border-kumo-line bg-kumo-base p-4">
      <summary className="font-semibold">{title || "Evidence"}</summary>
      {children}
    </details>
  ),
} as Components;

class Unparsable {}

/** Renders a report. Text that is not valid MDX is shown as plain Markdown. */
export function ReportText({ source }: { source: string }) {
  const body = useMemo(() => {
    const render = (mdx: boolean) => Markdown({ children: source, components: parts, remarkPlugins: mdx ? [remarkMdx, remarkGfm, safeMdx] : [remarkGfm] });
    if (usesMdx(source))
      try {
        return render(true);
      } catch {
        // an unclosed tag or a payload in braces
      }
    try {
      return render(false);
    } catch {
      return new Unparsable();
    }
  }, [source]);
  if (body instanceof Unparsable) return <pre className="whitespace-pre-wrap">{source}</pre>;
  return <article className="report">{body}</article>;
}

const names: Record<string, string> = {
  "penetration_test_report.md": "Full report",
  "vulnerabilities.csv": "Findings (CSV)",
  "vulnerabilities.json": "Findings (JSON)",
  "leads.json": "Unconfirmed leads (JSON)",
  "coverage.json": "Coverage (JSON)",
};
const label = (f: string) => names[f] ?? f.replace("vulnerabilities/", "").replace(/\.md$/, "").replaceAll("-", " ");

export function Report({ run }: { run: Run }) {
  const [files, setFiles] = useState<string[]>();
  const [file, setFile] = useState("");
  const [text, setText] = useState<string>();
  const [error, setError] = useState("");
  const base = "/api" + runPath(run.name) + "/files/";

  // The state is a dependency: the report appears when the run finishes.
  useEffect(() => {
    api<{ files: string[] }>("GET", runPath(run.name) + "/files").then(
      (r) => {
        setFiles(r.files);
        setFile((f) => f || (r.files.find((x) => x.endsWith(".md")) ?? ""));
      },
      (e) => setError(errorText(e)),
    );
  }, [run.name, run.state]);
  useEffect(() => {
    if (!file) return;
    const stop = new AbortController();
    setText(undefined);
    fetch(base + file, { signal: stop.signal })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error("The report could not be read."))))
      .then(setText, (e) => stop.signal.aborted || setError(errorText(e)));
    return () => stop.abort();
  }, [base, file, run.state]);

  if (error) return <ErrorText>{error}</ErrorText>;
  if (!files) return <Skeleton className="h-40" />;
  const docs = files.filter((f) => f.endsWith(".md"));
  return (
    <div className="grid gap-8">
      <div className="no-print flex flex-wrap items-end gap-3">
        {docs.length > 0 && (
          <>
            <Select label="Document" className="w-72 max-w-full" value={file} onChange={setFile} options={docs.map((f) => ({ value: f, label: label(f) }))} />
            <Button icon={Printer} onClick={() => window.print()}>
              Print or PDF
            </Button>
          </>
        )}
        {files.length > 0 && (
          <DropdownMenu>
            <DropdownMenu.Trigger render={<Button icon={DownloadSimple}>Download</Button>} />
            <DropdownMenu.Content>
              {files.map((f) => (
                <DropdownMenu.LinkItem key={f} href={base + f + "?download"}>
                  {label(f)}
                </DropdownMenu.LinkItem>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu>
        )}
      </div>
      {docs.length === 0 ? (
        <Empty size="sm" icon={<FileText size={32} className="text-kumo-subtle" />} title="There is no report yet" description="Each confirmed finding gets its own page as it is found, and the full report is written when the run finishes." />
      ) : text === undefined ? (
        <Skeleton className="h-40" />
      ) : (
        <ReportText source={text} />
      )}
    </div>
  );
}
