import assert from "node:assert/strict";
import test from "node:test";
import { isProse, sniffLang } from "./code.ts";

test("sniffLang", () => {
  const cases: [string, string][] = [
    ["POST /login HTTP/1.1\nHost: a.test", "http"],
    ["HTTP/2 200 OK", "http"],
    ["curl -d 'a=1' https://a.test", "bash"],
    ['{"ok":true}', "json"],
    ["[+] found: admin", "text"],
    ["<script>alert(1)</script>", "html"],
    ["import requests\nrequests.get(u)", "python"],
    ["SELECT * FROM users", "sql"],
    ["The form is injectable.", "text"],
  ];
  for (const [code, lang] of cases) assert.equal(sniffLang(code), lang, code);
});

test("isProse", () => {
  assert.equal(isProse("The login returned every row.\nNo password was needed."), true);
  assert.equal(isProse("uid=0(root) gid=0(root)\nLinux box 6.1"), false);
  assert.equal(isProse("curl https://a.test"), false);
});
