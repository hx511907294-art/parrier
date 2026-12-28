import { Badge, Table } from "@cloudflare/kumo";
import { words } from "@/lib/run";
import { Severity } from "./ui";

/** Values that are one of a few words read best as a badge. */
const TAGS = new Set(["status", "priority", "method", "role", "action", "outcome", "scope"]);
const isScalar = (v: unknown) => v === null || typeof v !== "object";
const isLong = (s: string) => s.includes("\n") || s.length > 90;
const none = <span className="text-kumo-subtle">none</span>;

/** Entries of the same kind, with plain values: endpoints, to-dos, tasks. */
const isRows = (list: unknown[]): list is Record<string, unknown>[] => list.every((x) => !!x && !isScalar(x) && !Array.isArray(x) && Object.values(x as object).every(isScalar));

/**
 * Arguments and results as labelled values, tables and blocks of text. Nothing is
 * shortened or left out: an operator approves a call by what this shows.
 */
export function Fields({ data, name = "" }: { data: unknown; name?: string }) {
  if (data === null || data === undefined) return none;
  if (typeof data === "string") {
    if (!data) return <span className="text-kumo-subtle">empty</span>;
    if (name === "severity") return <Severity level={data} />;
    if (TAGS.has(name) && data.length <= 24) return <Badge variant="secondary">{data}</Badge>;
    return name === "command" || name === "cmd" || isLong(data) ? (
      <pre className="rounded-lg bg-kumo-recessed px-3 py-2 font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{data}</pre>
    ) : (
      <span className="font-mono [overflow-wrap:anywhere]">{data}</span>
    );
  }
  if (typeof data !== "object") return <Badge variant="outline">{String(data)}</Badge>;
  if (Array.isArray(data)) {
    if (!data.length) return none;
    if (data.every(isScalar))
      return (
        <ul className="grid list-disc gap-0.5 pl-4 marker:text-kumo-subtle">
          {data.map((x, i) => (
            <li key={i} className="min-w-0">
              <Fields data={x} />
            </li>
          ))}
        </ul>
      );
    if (isRows(data)) return <Rows rows={data} />;
    return (
      <ul className="grid gap-2">
        {data.map((x, i) => (
          <li key={i} className="min-w-0 border-l-2 border-kumo-line pl-2.5">
            <Fields data={x} />
          </li>
        ))}
      </ul>
    );
  }
  const entries = Object.entries(data);
  if (!entries.length) return none;
  return (
    <dl className="grid min-w-0 gap-x-4 gap-y-1.5 sm:grid-cols-[max-content_minmax(0,1fr)]">
      {entries.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-kumo-subtle first-letter:uppercase">{words(k)}</dt>
          <dd className="min-w-0 max-sm:mb-1">
            <Fields data={v} name={k} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Rows({ rows }: { rows: Record<string, unknown>[] }) {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  return (
    <div className="min-w-0 overflow-x-auto rounded-lg ring ring-kumo-hairline">
      <Table>
        <Table.Header>
          <Table.Row>
            {columns.map((c) => (
              <Table.Head key={c} className="py-1.5! first-letter:uppercase">
                {words(c)}
              </Table.Head>
            ))}
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {rows.map((r, i) => (
            <Table.Row key={i}>
              {columns.map((c) => {
                const v = r[c];
                // Inside a table long text wraps in its own cell, without a box of its own.
                return (
                  <Table.Cell key={c} className="py-1.5! align-top text-[13px]!">
                    {typeof v === "string" && isLong(v) ? <span className="block min-w-64 font-mono whitespace-pre-wrap [overflow-wrap:anywhere]">{v}</span> : <Fields data={v} name={c} />}
                  </Table.Cell>
                );
              })}
            </Table.Row>
          ))}
        </Table.Body>
      </Table>
    </div>
  );
}
