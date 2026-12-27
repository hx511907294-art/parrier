import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMdx from "remark-mdx";
import { safeLink, safeMdx, usesMdx } from "./mdx.ts";

const render = (source: string, mdx = true) =>
  renderToStaticMarkup(createElement(Markdown, { remarkPlugins: mdx ? [remarkMdx, remarkGfm, safeMdx] : [remarkGfm], children: source }));

test("known components keep only literal attributes", () => {
  const html = render('<Callout type="warning" title="Scope" onClick="x" style={{a:1}} {...evil}>\n\nCheck **this**\n\n</Callout>');
  assert.match(html, /<callout-block type="warning" title="Scope">/);
  assert.match(html, /<strong>this<\/strong>/);
  assert.doesNotMatch(html, /onclick|style|evil/i);
});

test("a block component on one line is not left inside a paragraph", () => {
  assert.equal(
    render('Before <Callout title="A">one **two** <Evidence>three</Evidence></Callout> after <Severity level="low" />').replaceAll("\n", ""),
    '<p>Before </p><callout-block title="A"><p>one <strong>two</strong> </p><evidence-block><p>three</p></evidence-block></callout-block><p> after <severity-block level="low"></severity-block></p>',
  );
  assert.equal(render("<Callout>\n\nplain\n\n</Callout>").match(/<p>/g)?.length, 1);
});

test("nothing is evaluated and other tags are text", () => {
  globalThis.pwned = 0;
  const html = render('Before {globalThis.pwned = 1} after\n\n<script>alert(1)</script>\n\n<constructor />\n\n<img src="http://evil/x" />\n\n{globalThis.pwned = 2}\n\nimport x from "y"\n\nexport const a = 1');
  assert.equal(globalThis.pwned, 0);
  assert.doesNotMatch(html, /<(script|img|constructor)/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /\{globalThis\.pwned = 1\}/);
});

test("plain Markdown shows raw HTML as text", () => {
  const html = render('<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1))', false);
  assert.doesNotMatch(html, /<img|javascript:/);
});

test("usesMdx", () => {
  assert.equal(usesMdx("payload <script>{{7*7}}</script>"), false);
  assert.equal(usesMdx('<Severity level="high" />'), true);
});

test("safeLink", () => {
  assert.equal(safeLink("https://a.b/c"), "https://a.b/c");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "//evil", "/api/logout", "https://u:p@a.b", undefined]) assert.equal(safeLink(bad), undefined);
});

declare global {
  var pwned: number;
}
