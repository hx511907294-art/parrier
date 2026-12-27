import { coats, figure, hueStep, shapes, side } from "@/lib/fins";

/** An agent's figure from the 3D view, flat: its picture in the conversation. */
export function Figure({ agent, className = "size-7" }: { agent: string; className?: string }) {
  const { kind, nth } = figure(agent);
  const turned = (c: string) => `hsl(from ${c} calc(h + ${hueStep(nth) * 360}) s l)`;
  const { dark, light } = coats[kind];
  const body = `light-dark(${turned(light[0])}, ${turned(dark[0])})`;
  const accent = `light-dark(${light[1]}, ${dark[1]})`;
  return (
    <svg aria-hidden viewBox="-6.5 -10.5 13 12" className={`shrink-0 ${className}`}>
      {shapes[kind].map(([x, y, a]) => (
        <rect key={`${x} ${y}`} x={x * side(nth) - 0.5} y={-y - 0.5} width={0.95} height={0.95} style={{ fill: a ? accent : body }} />
      ))}
    </svg>
  );
}
