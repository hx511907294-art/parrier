import assert from "node:assert/strict";
import { test } from "node:test";
import { RADIUS, RED, ROUND, shark, sharkAt, ship } from "./hunt.ts";

test("the shark circles the ships with only its fin out", () => {
  const top = Math.max(...shark().filter(([x]) => x > -10).map(([, y]) => y));
  for (let t = 0; t < ROUND; t += 0.5) {
    const [x, y, z] = sharkAt(t);
    assert.ok(Math.abs(Math.hypot(x, z) - RADIUS) < 1e-9);
    assert.ok(y + 3 < -0.5 && y + top > 3);
  }
});

test("models sit on the grid and are symmetric", () => {
  for (const model of [shark(), ship()]) {
    const cells = new Set(model.map(([x, y, z]) => `${x},${y},${z}`));
    for (const [x, y, z, shade] of model) {
      assert.ok([x, y, z].every(Number.isInteger) && (shade === RED || (shade >= 0 && shade <= 1)));
      assert.ok(cells.has(`${x},${y},${-z === 0 ? 0 : -z}`));
    }
    assert.ok(model.length < 1200);
  }
});
