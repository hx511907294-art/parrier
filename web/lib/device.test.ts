import assert from "node:assert/strict";
import test from "node:test";
import { device } from "./device.ts";

test("device", () => {
  assert.deepEqual(device("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/140 Safari/537.36 Edg/140"), { name: "Edge on Windows", phone: false });
  assert.deepEqual(device("Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Version/19 Mobile Safari/604.1"), { name: "Safari on iPhone", phone: true });
  assert.equal(device().name, "Unknown device");
});
