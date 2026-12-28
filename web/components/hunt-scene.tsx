"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { RED, ROUND, shark, sharkAt, ship, swell, type Voxel } from "@/lib/hunt";
import type { SceneMode } from "./stage";

type Clock = { t: number };
type Look = { low: string; high: string; shadow: string; dark: string; light: string; red: string };
const looks: Record<"dark" | "light", Look> = {
  dark: { low: "#191a1e", high: "#43454b", shadow: "#8a8c91", dark: "#1b1c20", light: "#f0ede5", red: "#fe422e" },
  light: { low: "#d3d2ce", high: "#f1f0ed", shadow: "#8b8a87", dark: "#26272b", light: "#fbfaf7", red: "#c2301f" },
};

const SEA = 33;
const cube = new THREE.BoxGeometry(0.94, 0.94, 0.94); // the gap draws the grid
// Below the surface the shark only shows as lit tiles, with its eyes and gills.
const surface = [new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.8)];
const o = new THREE.Object3D();
const c = new THREE.Color();

function useShades(model: Voxel[], look: Look) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    const [a, b] = [new THREE.Color(look.dark), new THREE.Color(look.light)];
    model.forEach(([x, y, z, shade], i) => {
      o.position.set(x, y, z);
      o.updateMatrix();
      mesh.current!.setMatrixAt(i, o.matrix);
      mesh.current!.setColorAt(i, shade === RED ? c.set(look.red) : c.lerpColors(a, b, shade ** 2.2));
    });
    mesh.current!.instanceMatrix.needsUpdate = true;
    mesh.current!.instanceColor!.needsUpdate = true;
  }, [model, look]);
  return mesh;
}

function Water({ clock, look, footprint }: { clock: Clock; look: Look; footprint: Map<string, number> }) {
  const mesh = useRef<THREE.InstancedMesh>(null);
  const tiles = useMemo(() => {
    const out: [number, number, number][] = [];
    for (let x = -SEA; x <= SEA; x++)
      for (let z = -SEA; z <= SEA; z++) {
        const r = Math.hypot(x, z) / SEA;
        if (r <= 1) out.push([x, z, Math.min(1, (1 - r) * 4.5)]); // tiles shrink away towards the rim
      }
    return out;
  }, []);
  const colors = useMemo(() => [look.low, look.high, look.shadow, look.red, look.dark].map((x) => new THREE.Color(x)), [look]);

  useFrame(() => {
    const m = mesh.current;
    if (!m) return;
    const t = clock.t;
    const [low, high, shadow, red, dark] = colors;
    const [sx, , sz] = sharkAt(t);
    const [nx, , nz] = sharkAt(t + 0.05);
    const len = Math.hypot(nx - sx, nz - sz);
    const [cos, sin] = [(nx - sx) / len, (nz - sz) / len];
    tiles.forEach(([x, z, size], i) => {
      const h = swell(x, z, t);
      c.lerpColors(low, high, THREE.MathUtils.clamp(h * 0.4 + 0.4, 0, 1));
      const [dx, dz] = [x - sx, z - sz];
      const under = footprint.get(`${Math.round(dx * cos + dz * sin)},${Math.round(dz * cos - dx * sin)}`);
      if (under !== undefined) c.lerp(under === RED ? red : under === 0 ? dark : shadow, 0.85);
      o.position.set(x, h - 0.5, z);
      o.scale.set(size, 1, size);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
      m.setColorAt(i, c);
    });
    o.scale.setScalar(1);
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  });
  return (
    <instancedMesh ref={mesh} args={[cube, undefined, tiles.length]} frustumCulled={false} receiveShadow>
      <meshLambertMaterial />
    </instancedMesh>
  );
}

function Shark({ clock, look, model }: { clock: Clock; look: Look; model: Voxel[] }) {
  const group = useRef<THREE.Group>(null);
  const mesh = useShades(model, look);
  useFrame(() => {
    const t = clock.t;
    const p = sharkAt(t);
    const n = sharkAt(t + 0.05);
    group.current?.position.set(...p);
    group.current?.rotation.set(0, Math.atan2(p[2] - n[2], n[0] - p[0]), 0);
    // The body bends one slice at a time, most at the tail.
    model.forEach(([x, y, z], i) => {
      const s = Math.max(0, (6 - x) / 22);
      o.position.set(x, y, z + 2.6 * s * s * Math.sin(x * 0.2 + t * 5));
      o.updateMatrix();
      mesh.current?.setMatrixAt(i, o.matrix);
    });
    if (mesh.current) mesh.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <group ref={group}>
      <instancedMesh ref={mesh} args={[cube, undefined, model.length]} frustumCulled={false} castShadow>
        <meshLambertMaterial clippingPlanes={surface} clipShadows />
      </instancedMesh>
    </group>
  );
}

function Ship({ clock, look, model, at, heading }: { clock: Clock; look: Look; model: Voxel[]; at: [number, number]; heading: number }) {
  const group = useRef<THREE.Group>(null);
  const mesh = useShades(model, look);
  useFrame(() => {
    const t = clock.t;
    const [x, z] = at;
    group.current?.position.set(x, swell(x, z, t) + 0.6, z);
    group.current?.rotation.set(0.05 * Math.sin(t * 0.9 + x), heading, 0.05 * Math.sin(t * 0.7 + z));
  });
  return (
    <group ref={group}>
      <instancedMesh ref={mesh} args={[cube, undefined, model.length]} frustumCulled={false} castShadow receiveShadow>
        <meshLambertMaterial />
      </instancedMesh>
    </group>
  );
}

/** Isometric view that keeps the sea inside any panel shape. */
function Frame() {
  const { camera, size } = useThree();
  useEffect(() => {
    camera.position.set(60, 46, 60);
    camera.lookAt(0, 2, 0);
    camera.zoom = Math.min(size.width / 66, size.height / 48);
    camera.updateProjectionMatrix();
  }, [camera, size.width, size.height]);
  return null;
}

function Tick({ clock, still }: { clock: Clock; still: boolean }) {
  useFrame((_, dt) => {
    if (!still) clock.t += Math.min(dt, 0.1);
  }, -1);
  return null;
}

export default function HuntScene({ dark, still, awake }: SceneMode) {
  const look = looks[dark ? "dark" : "light"];
  const clock = useRef<Clock>({ t: ROUND * 0.93 }).current; // starts with the shark in front
  const { fish, boat, footprint } = useMemo(() => {
    const fish = shark();
    // The shark seen from above: the highest voxel of each column.
    const footprint = new Map([...fish].sort((a, b) => a[1] - b[1]).map(([x, , z, shade]) => [`${x},${z}`, shade]));
    return { fish, boat: ship(), footprint };
  }, []);
  return (
    <Canvas shadows orthographic onCreated={({ gl }) => void (gl.localClippingEnabled = true)} dpr={[1, 1.75]} camera={{ near: 1, far: 200, position: [60, 46, 60] }} frameloop={!awake ? "never" : still ? "demand" : "always"}>
      <Tick clock={clock} still={still} />
      <Frame />
      <ambientLight intensity={dark ? 1.1 : 1.7} />
      <directionalLight position={[8, 50, 34]} intensity={dark ? 2.6 : 2} castShadow shadow-mapSize={[1024, 1024]} shadow-normalBias={0.05}>
        <orthographicCamera attach="shadow-camera" args={[-36, 36, 36, -36, 1, 110]} />
      </directionalLight>
      <Water clock={clock} look={look} footprint={footprint} />
      <Shark clock={clock} look={look} model={fish} />
      <Ship clock={clock} look={look} model={boat} at={[-5, 6]} heading={0.35} />
      <Ship clock={clock} look={look} model={boat} at={[6, -7]} heading={-0.5} />
    </Canvas>
  );
}
