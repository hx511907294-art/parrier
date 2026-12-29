"use client";

import { useEffect, useState } from "react";
import type { HighlighterCore, ThemedToken } from "shiki/core";
import { sniffLang } from "@/lib/code";
import { CopyButton } from "./ui";

const known = ["http", "json", "bash", "python", "javascript", "sql", "html", "yaml", "php"];
const aliases: Record<string, string> = { sh: "bash", shell: "bash", console: "bash", node: "javascript", js: "javascript", ts: "javascript", py: "python", xml: "html", yml: "yaml" };

let loading: Promise<HighlighterCore> | undefined;
/** Loaded with the first code block. The JavaScript engine needs no WebAssembly, so the page's CSP stays strict. */
const highlighter = () =>
  (loading ??= Promise.all([import("shiki/core"), import("shiki/engine/javascript")]).then(([core, engine]) =>
    core.createHighlighterCore({
      engine: engine.createJavaScriptRegexEngine({ forgiving: true }),
      themes: [import("@shikijs/themes/github-light-default"), import("@shikijs/themes/github-dark-default")],
      langs: [
        import("@shikijs/langs/http"), import("@shikijs/langs/json"), import("@shikijs/langs/bash"), import("@shikijs/langs/python"),
        import("@shikijs/langs/javascript"), import("@shikijs/langs/sql"), import("@shikijs/langs/html"), import("@shikijs/langs/yaml"),
        import("@shikijs/langs/php"),
      ],
    }),
  ));

/** Code to read, run or paste. It is rendered as text nodes, never as HTML. */
export function Code({ text, lang }: { text: string; lang?: string }) {
  const name = aliases[lang ?? ""] ?? lang ?? sniffLang(text);
  const [lines, setLines] = useState<{ of: string; tokens: ThemedToken[][] }>();
  useEffect(() => {
    // ponytail: very long output stays plain; highlight it in a worker if that hurts.
    if (!known.includes(name) || text.length > 40_000) return;
    let gone = false;
    highlighter().then(
      (h) => {
        if (gone) return;
        const { tokens } = h.codeToTokens(text, { lang: name, themes: { light: "github-light-default", dark: "github-dark-default" }, defaultColor: "light-dark()" });
        setLines({ of: name + text, tokens });
      },
      () => {}, // the plain text stays
    );
    return () => {
      gone = true;
    };
  }, [text, name]);
  return (
    <figure className="code">
      <figcaption>
        <span>{name === "text" ? "output" : name}</span>
        <CopyButton text={text} />
      </figcaption>
      <pre tabIndex={0}>
        <code>
          {lines?.of === name + text
            ? lines.tokens.map((line, i) => (
                <span key={i}>
                  {i > 0 && "\n"}
                  {line.map((t, j) => (
                    <span key={j} style={t.htmlStyle as React.CSSProperties}>
                      {t.content}
                    </span>
                  ))}
                </span>
              ))
            : text}
        </code>
      </pre>
    </figure>
  );
}
