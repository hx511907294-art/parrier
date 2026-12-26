// The login scene in numbers: one voxel is one unit, for sea, shark and ships.
// Everything is a function of time, so a still frame (reduced motion) is just
// one moment of it.
export const ROUND = 24; // seconds
export const RADIUS = 19;

/** Circles the ships just under the surface, so only the fin is out. */
export function sharkAt(t: number): [number, number, number] {
  const a = Math.PI / 4 - (Math.PI * 2 * t) / ROUND; // the camera looks along the diagonal
  return [Math.cos(a) * RADIUS, -3.9 + 0.35 * Math.sin(t * 0.8), Math.sin(a) * RADIUS];
}

export const swell = (x: number, z: number, t: number) => 0.7 * Math.sin(x * 0.17 + t * 0.9) + 0.55 * Math.sin(z * 0.21 - t * 0.7 + x * 0.06);

export const RED = -1;
/** x, y, z and a shade: 0 is the darkest, 1 the lightest, RED the accent. */
export type Voxel = [number, number, number, number];

const HALF = 14; // half the shark's length
const line = (s: number, points: [number, number][]) => {
  const i = Math.max(1, points.findIndex(([at]) => at >= s));
  const [a, va] = points[i - 1];
  const [b, vb] = points[i];
  return va + ((vb - va) * (s - a)) / (b - a);
};
const girth = (s: number) => line(s, [[0, 0.7], [0.08, 1.7], [0.25, 3], [0.42, 3.4], [0.6, 2.7], [0.78, 1.5], [0.92, 0.8], [1, 0.7]]);

/** A great white, nose towards +x: dark back, light belly. */
export function shark(): Voxel[] {
  const out = new Map<string, Voxel>();
  const put = (x: number, y: number, z: number, shade: number) => out.set(`${x},${y},${z}`, [x, y, z, shade]);
  const inside = (x: number, y: number, z: number) => {
    const s = (HALF - x) / (2 * HALF);
    return s >= 0 && s <= 1 && (y / girth(s)) ** 2 + (z / (girth(s) * 0.86)) ** 2 <= 1.02;
  };
  for (let x = -HALF; x <= HALF; x++)
    for (let y = -4; y <= 4; y++)
      for (let z = -4; z <= 4; z++) {
        if (!inside(x, y, z)) continue;
        const buried = inside(x + 1, y, z) && inside(x - 1, y, z) && inside(x, y + 1, z) && inside(x, y - 1, z) && inside(x, y, z + 1) && inside(x, y, z - 1);
        if (!buried) put(x, y, z, y >= 0 ? 0.45 : 1);
      }
  for (let h = 0; h < 6; h++) for (let x = 3 - h; x >= -1 - Math.ceil(h * 0.55); x--) put(x, 3 + h, 0, h === (x >= -1 ? 3 : 2) ? RED : 0.38); // dorsal, cut in red like the logo
  for (let h = 0; h < 7; h++) for (const x of [-14 - Math.ceil(h * 0.6), -15 - Math.ceil(h * 0.6)]) put(x, h, 0, 0.45); // tail
  for (let h = 1; h < 5; h++) for (const x of h < 4 ? [-14 - Math.ceil(h * 0.5), -15 - Math.ceil(h * 0.5)] : [-16]) put(x, -h, 0, 0.45);
  for (const side of [-1, 1]) {
    for (let w = 0; w < 7; w++) for (let x = 5 - w; x >= 2 - Math.round(w * 1.05); x--) put(x, -1 - Math.floor(w / 2.5), side * (3 + w), w > 5 ? 0.3 : 0.45); // pectorals
    for (const [x, w] of [[-6, 2], [-7, 2], [-7, 3]]) put(x, -1, side * w, 0.45);
    put(10, 1, side * 2, 0); // eyes
    for (const x of [5, 6]) for (const y of [0, 1]) put(x, y, side * 3, x === 5 ? RED : 0.2); // gills
  }
  return [...out.values()];
}

/** A pirate ship of 15 voxels, bow towards +x. */
export function ship(): Voxel[] {
  const out: Voxel[] = [];
  const beam = (x: number) => (x > 6 ? 0 : x > 4 ? 1 : x < -5 ? 1 : 2);
  for (let x = -7; x <= 7; x++) {
    const b = beam(x);
    const deck = x < -3 ? 3 : x > 5 ? 2 : 1;
    for (let y = -1; y <= deck; y++)
      for (let z = -b; z <= b; z++) if (Math.abs(z) === b || y === deck || x === -7) if (!(y === -1 && (Math.abs(x) > 5 || Math.abs(z) > 1))) out.push([x, y, z, y === deck ? 0.62 : y === 0 && b === 2 && x % 2 === 0 ? 0.05 : 0.3]);
  }
  for (const x of [8, 9]) out.push([x, x - 5, 0, 0.3]); // bowsprit
  const sail = (x: number, from: number, to: number, half: number) => {
    for (let y = from; y <= to; y++)
      for (let z = -half; z <= half; z++) out.push([x + (Math.abs(z) < half && y > from && y < to ? 1 : 0), y, z, 1]);
  };
  for (let y = 2; y <= 15; y++) out.push([-1, y, 0, 0.3]);
  for (let y = 2; y <= 11; y++) out.push([4, y, 0, 0.3]);
  sail(0, 4, 8, 3);
  sail(0, 10, 12, 2);
  sail(5, 4, 8, 2);
  for (const [dx, dy] of [[1, 0], [2, 0], [3, 0], [1, 1], [2, 1], [3, 1]]) out.push([-1 - dx, 14 + dy, 0, 0]); // black flag
  return out;
}
