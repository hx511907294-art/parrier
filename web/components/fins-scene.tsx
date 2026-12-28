"use client";

import { Canvas, useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type RefObject } from "react";
import * as THREE from "three";
import { coats, hueStep, shapes, side, type Fin } from "@/lib/fins";
import type { SceneMode } from "./stage";

const looks = {
  dark: { low: "#2a2d33", high: "#5a5e67", wait: "#f2c14e" },
  light: { low: "#dcdbd7", high: "#f7f6f3", wait: "#d99a00" },
};
const PULSE = 1.8; // seconds between two calls for attention
const VOXEL = 0.048; // of the height of its slot
const cube = new THREE.BoxGeometry(0.94, 0.94, 0.94); // the gap draws the grid, as on the login page
const REACH = 7;
const tiles: [number, number, number][] = [];
for (let x = -REACH; x <= REACH; x++)
  for (let z = -REACH; z <= REACH; z++) {
    const r = Math.hypot(x, z);
    if (r <= REACH) tiles.push([x, z, Math.min(1, (1 - r / (REACH + 0.6)) * 3)]);
  }
const o = new THREE.Object3D();
const c = new THREE.Color();

/** A fin in its own patch of water. New work sends out one ripple. */
function FinMesh({ fin, cells, dark, still }: { fin: Fin; cells: RefObject<HTMLElement | null> } & Omit<SceneMode, "awake">) {
  const group = useRef<THREE.Group>(null);
  const body = useRef<THREE.InstancedMesh>(null);
  const water = useRef<THREE.InstancedMesh>(null);
  const s = useRef({ t: fin.id.length * 1.7 + fin.id.charCodeAt(fin.id.length - 1), rise: still ? 0 : -9, ripple: 9, beat: 0, calls: fin.calls }).current;
  const shape = shapes[fin.kind];
  const look = useMemo(() => {
    const theme = dark ? "dark" : "light";
    const [body, accent] = coats[fin.kind][theme].map((v) => new THREE.Color(v));
    const { low, high, wait } = looks[theme];
    // Others of the same role: a nearby hue, and every second one faces the other way.
    const { h, s, l } = body.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    return { body: body.setHSL(h + hueStep(fin.nth), s, l, THREE.SRGBColorSpace), accent, low: new THREE.Color(low), high: new THREE.Color(high), wait: new THREE.Color(wait) };
  }, [dark, fin.kind, fin.nth]);

  useEffect(() => {
    if (fin.calls > s.calls) s.ripple = 0;
    s.calls = fin.calls;
  }, [fin.calls, s]);

  useFrame(({ size }, raw) => {
    const cell = cells.current?.querySelector<HTMLElement>(`[data-fin="${CSS.escape(fin.id)}"]`);
    if (!cell || !group.current || !body.current || !water.current) return;
    // The page lays out the slots; the fins follow them.
    group.current.position.set(cell.offsetLeft + cell.offsetWidth / 2 - size.width / 2, size.height / 2 - cell.offsetTop - cell.offsetHeight * 0.64, 0);
    const dt = still ? 0 : Math.min(raw, 0.1);
    if (fin.mood !== "still") s.t += dt;
    s.ripple += dt;
    const waits = fin.mood === "wait";
    s.beat = waits ? s.beat + dt : 0;
    if (waits && s.beat % PULSE < dt) s.ripple = 0;
    // 1 at each beat, then it fades. Without motion it stays amber.
    const pulse = !waits ? 0 : still ? 1 : 0.5 + 0.5 * Math.cos((s.beat / PULSE) * 2 * Math.PI);
    group.current.scale.setScalar(cell.offsetHeight * VOXEL * (still ? 1 : 1 + 0.14 * pulse));
    s.rise = still ? 0 : s.rise * Math.exp(-dt * 3);
    const lift = s.rise + 0.45 * Math.sin(s.t * 1.5);

    shape.forEach(([x, y, accent], i) => {
      o.position.set(x * side(fin.nth), y + lift, 0);
      o.scale.setScalar(y + lift < -1 ? 0 : 1); // under water
      o.updateMatrix();
      body.current!.setMatrixAt(i, o.matrix);
      body.current!.setColorAt(i, c.copy(accent ? look.accent : look.body).lerp(look.wait, waits ? 0.35 + 0.65 * pulse : 0));
    });
    tiles.forEach(([x, z, edge], i) => {
      const r = Math.hypot(x, z);
      const wave = Math.exp(-((r - s.ripple * 6) ** 2) / 1.5) * Math.max(0, 1 - s.ripple / 1.4);
      const h = 0.22 * Math.sin(x * 0.5 + s.t) + 0.18 * Math.sin(z * 0.6 - s.t * 0.8) + wave;
      o.position.set(x, h - 0.9, z);
      o.scale.set(edge, 1, edge);
      o.updateMatrix();
      water.current!.setMatrixAt(i, o.matrix);
      water.current!.setColorAt(i, c.lerpColors(look.low, look.high, THREE.MathUtils.clamp(0.35 + h * 0.7, 0, 1)));
    });
    for (const m of [body.current, water.current]) {
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor!.needsUpdate = true;
    }
  });
  return (
    <group ref={group} rotation={[0.5, -0.35, 0]}>
      <instancedMesh ref={body} args={[cube, undefined, shape.length]} frustumCulled={false}>
        <meshLambertMaterial />
      </instancedMesh>
      <instancedMesh ref={water} args={[cube, undefined, tiles.length]} frustumCulled={false}>
        <meshLambertMaterial />
      </instancedMesh>
    </group>
  );
}

export default function FinsScene({ fins, cells, dark, still, awake }: { fins: Fin[]; cells: RefObject<HTMLElement | null> } & SceneMode) {
  return (
    <Canvas
      orthographic
      dpr={[1, 2]}
      camera={{ position: [0, 0, 300], near: 1, far: 600, zoom: 1 }}
      frameloop={!awake ? "never" : still ? "demand" : "always"}
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    >
      <ambientLight intensity={dark ? 1.3 : 1.7} />
      <directionalLight position={[-3, 6, 5]} intensity={dark ? 2.2 : 1.9} />
      {fins.map((f) => (
        <FinMesh key={f.id} fin={f} cells={cells} dark={dark} still={still} />
      ))}
    </Canvas>
  );
}
