import assert from "node:assert/strict";
import { test } from "node:test";
import { matches, offered } from "./models.ts";

test("a search matches words in any order and any case", () => {
  assert.ok(matches("anthropic/claude-opus-4", "Opus claude"));
  assert.ok(matches("anthropic/claude-opus-4", ""));
  assert.ok(matches("anthropic/claude-opus-4", " claude "));
  assert.ok(!matches("anthropic/claude-opus-4", "claude sonnet"));
});

test("an id the provider does not list can still be used", () => {
  assert.deepEqual(offered(["a", "b"], ""), ["a", "b"]);
  assert.deepEqual(offered(["a", "b"], "a"), ["a", "b"]);
  assert.deepEqual(offered(["a", "b"], " new-model "), ["a", "b", "new-model"]);
  assert.deepEqual(offered(["a", "b"], "two words"), ["a", "b"]);
});
