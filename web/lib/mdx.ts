// Reports are written by a model that has read hostile pages. MDX here means
// syntax only: a few known components with literal text attributes. Nothing in a
// report is ever evaluated; everything else MDX allows becomes visible text.

type Node = {
  type: string; name?: string | null; value?: string; children?: Node[]; attributes?: Attr[];
  data?: Record<string, unknown>; position?: { start: { offset?: number }; end: { offset?: number } };
};
type Attr = { type: string; name?: string; value?: unknown };

export const components: Record<string, string[]> = {
  Callout: ["type", "title"],
  Severity: ["level"],
  Finding: ["id", "title", "severity", "cvss", "endpoint"],
  Evidence: ["title"],
};

/** Plain Markdown is not valid MDX (a payload like `<img` breaks it), so only a
 * report that uses a component is parsed as MDX. */
export const usesMdx = (source: string) => new RegExp(`<(${Object.keys(components).join("|")})[\\s/>]`).test(source);

export function safeMdx() {
  return (tree: Node, file: { value: unknown }) => {
    const source = String(file.value);
    const visit = (parent: Node) => {
      parent.children = parent.children?.flatMap((node): Node[] => {
        const block = node.type === "mdxJsxFlowElement";
        if (block || node.type === "mdxJsxTextElement") {
          const allowed = node.name ? components[node.name] : undefined;
          if (allowed && Object.hasOwn(components, node.name!)) {
            const props: Record<string, string> = {};
            for (const a of node.attributes ?? [])
              if (a.type === "mdxJsxAttribute" && a.name && allowed.includes(a.name) && typeof a.value === "string") props[a.name] = a.value;
            visit(node);
            return [{ type: "component", children: node.children, data: { hName: node.name!.toLowerCase() + "-block", hProperties: props } }];
          }
          return [asText(node, source, block)];
        }
        if (node.type.startsWith("mdx")) return [asText(node, source, node.type !== "mdxTextExpression")];
        visit(node);
        return node.type === "paragraph" ? lift(node) : [node];
      });
    };
    visit(tree);
  };
}

const isBlock = (n: Node) => n.type === "component" && n.data?.hName !== "severity-block";

/** A block component written on one line parses as part of a paragraph, where HTML
 * allows no blocks. This gives it its own place and keeps the text around it. */
function lift(paragraph: Node): Node[] {
  const out: Node[] = [];
  let text: Node[] = [];
  const flush = () => {
    if (text.some((n) => n.type !== "text" || n.value?.trim())) out.push({ ...paragraph, children: text });
    text = [];
  };
  for (const n of paragraph.children ?? []) {
    if (!isBlock(n)) {
      text.push(n);
      continue;
    }
    flush();
    out.push({ ...n, children: lift({ type: "paragraph", children: n.children }) });
  }
  flush();
  return out;
}

function asText(node: Node, source: string, block: boolean): Node {
  const value = source.slice(node.position?.start.offset ?? 0, node.position?.end.offset ?? 0);
  return block ? { type: "paragraph", children: [{ type: "text", value }] } : { type: "text", value };
}

/** Only web links leave a report, and none carries credentials. */
export function safeLink(href: unknown): string | undefined {
  if (typeof href !== "string") return undefined;
  if (/^#[\w-]*$/.test(href)) return href;
  try {
    const u = new URL(href);
    return (u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password ? u.href : undefined;
  } catch {
    return undefined;
  }
}
