// Where every fin swims. Kept apart from the scene so it can be tested.
import type { AgentRow, Run } from "./api.ts";

/** The closer an agent's work is to proving something, the tighter it circles. */
const radius: Record<string, number> = { validate: 1.7, exploit: 2.6, lead: 3.5, reviewer: 4.2, report: 4.2, cleanup: 4.2, recon: 5 };
export const rings = [1.7, 2.6, 3.5, 5];

export type Fin = { agent: AgentRow; radius: number; phase: number; size: number; mood: "swim" | "wait" | "still" | "sink"; failed: boolean };

export function fins(run: Run): Fin[] {
  const live = run.state === "running" || run.state === "waiting" || run.state === "paused" || run.state === "starting";
  const byRole: Record<string, number> = {};
  return run.agents.map((agent, i) => {
    const n = (byRole[agent.role] = (byRole[agent.role] ?? -1) + 1);
    const waiting = run.pending.some((p) => p.agent === agent.name);
    return {
      agent,
      radius: (radius[agent.role] ?? 4.6) + (n % 3) * 0.28,
      phase: n * 2.4 + i * 1.1, // the golden angle keeps same-role fins apart
      size: agent.role === "lead" ? 1.25 : 0.85,
      mood: agent.status !== "running" || !live ? "sink" : waiting ? "wait" : run.state === "paused" ? "still" : "swim",
      failed: agent.status === "failed",
    };
  });
}

/** Runs sit in a loose row, so names never cover each other. */
export function place(i: number, count: number): [number, number] {
  const x = (i - (count - 1) / 2) * 12.5;
  return [x, count > 1 ? (i % 2 ? -2.6 : 2.6) : 0];
}

export const waveHeight = (x: number, z: number, t: number) =>
  0.13 * Math.sin(x * 0.55 + t * 0.7) + 0.1 * Math.sin(z * 0.75 - t * 0.55 + x * 0.2) + 0.05 * Math.sin((x + z) * 1.7 + t * 1.3);
