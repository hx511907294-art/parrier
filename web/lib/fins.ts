// One fin for each agent at work, or for each live run. Kept apart from the
// scene so it can be tested.
import type { Run } from "./api.ts";
import { tree } from "./run.ts";

/** `nth` tells agents of one role apart: recon, recon-2, … */
export type Fin = { id: string; label: string; kind: string; nth: number; mood: "swim" | "wait" | "still"; calls: number };

const calm = (run: Run) => (run.state === "paused" ? "still" : "swim");

/** Agents that ended are only in the list. */
export const agentFins = (run: Run): Fin[] =>
  tree(run.agents)
    .filter(({ agent }) => agent.status === "running")
    .map(({ agent }) => ({ id: agent.name, label: agent.name, ...figure(agent.name, agent.role), calls: agent.calls, mood: run.pending.some((p) => p.agent === agent.name) ? "wait" : calm(run) }));

export const runFins = (runs: Run[]): Fin[] =>
  runs.map((run) => ({ id: run.name, label: (run.target || run.name).replace(/^https?:\/\//, ""), kind: "lead", nth: 1, calls: run.agents.reduce((n, a) => n + a.calls, 0), mood: run.pending.length ? "wait" : calm(run) }));

/** x, y and whether the voxel has the accent colour; one voxel thick, y 0 at the water. */
type Voxel = [number, number, boolean];
/** Drawn as seen: # is the body, + the accent. */
const draw = (...rows: string[]): Voxel[] =>
  rows.flatMap((row, i) => [...row].flatMap((ch, x): Voxel[] => (ch === "." ? [] : [[x - (row.length - 1) / 2, rows.length - 1 - i, ch === "+"]])));

/** What each role shows above the water. The lead has the fin of the mark, with the stroke that cuts it. */
export const shapes: Record<string, Voxel[]> = {
  lead: [[-5, 4], [-4, 4], [-3, 3], [-3, 3], [-2, 3], [-2, 3], [-1, 3], [0, 3], [1, 4], [3, 5]].flatMap(([from, to], y) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i).map((x): Voxel => [x, y, y === 3 + Math.floor((x + 3) / 3)]),
  ),
  // An anglerfish's lantern: it lights up what is there.
  recon: draw("...####....", "..##..##...", ".##....#...", ".#....+++..", ".#....+++..", ".##...+++..", ".##........", ".###.......", "#####......", "#######...."),
  // A sawfish's blade.
  exploit: draw("....#....", "...###...", ".++###++.", "...###...", ".++###++.", "...###...", ".++###++.", "...###...", ".++###++.", "...###..."),
  // A whale's tail.
  validate: draw("+.........+", "++.......++", "###+...+###", ".#########.", "..#######..", "....###....", "....###....", "....###....", "...#####..."),
  // A sailfish's sail, open like a page.
  report: draw("#+........", "##+#......", "##+##+....", "##+##+#...", "##+##+##+.", "##+##+##+#", "##+##+##+#", ".#+##+##+."),
  // A crab's claw: it picks up what is left.
  cleanup: draw(".##...##.", "##.....##", "##.....##", "###...###", "####.####", ".#######.", "..#####..", "...+++...", "...###...", "...###..."),
};

/** Body and accent. The lead wears the colours of the mark; amber is kept for "answer me". */
export const coats: Record<string, { dark: [string, string]; light: [string, string] }> = {
  lead: { dark: ["#f0ede5", "#fe422e"], light: ["#26272b", "#c2301f"] },
  recon: { dark: ["#2fa899", "#d5fff5"], light: ["#0f8375", "#4fe0cb"] },
  exploit: { dark: ["#e0402f", "#f0ede5"], light: ["#c2301f", "#26272b"] },
  validate: { dark: ["#4287db", "#cfe3fb"], light: ["#2563b0", "#85b6f0"] },
  report: { dark: ["#9170de", "#e0d4fa"], light: ["#6a48b8", "#b9a2ee"] },
  cleanup: { dark: ["#67a846", "#dcf2cb"], light: ["#447f28", "#9ad07a"] },
};

/** Which figure an agent has. Workers are named after their role. */
export const figure = (name: string, role = name.replace(/-\d+$/, "")) => ({ kind: role in shapes ? role : "lead", nth: Number(/-(\d+)$/.exec(name)?.[1] ?? 1) });
/** Turns the hue and the side for the others of one role. */
export const hueStep = (nth: number) => ((nth - 1) % 4) * -0.09;
export const side = (nth: number) => (nth % 2 ? 1 : -1);
