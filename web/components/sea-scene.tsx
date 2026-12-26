"use client";

import { Html, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { severities, type Run } from "@/lib/api";
import { fins, place, rings, waveHeight, type Fin } from "@/lib/sea";

export type SeaProps = {
  runs: Run[];
  selected?: string;
  onSelect: (run: string, agent?: string) => void;
  dark: boolean;
  still: boolean;
  awake: boolean;
};

const palettes = {
  dark: { fog: "#0b0c0e", deep: "#0d1115", crest: "#2b3640", fin: "#f0ede5", accent: "#fe422e", wait: "#f2c14e", ring: "#6b7780", rock: "#1b2026", sunk: "#5d6066" },
  light: { fog: "#f6f6f4", deep: "#dfe3e4", crest: "#a9b7bd", fin: "#17191d", accent: "#c2301f", wait: "#a87900", ring: "#7d8a91", rock: "#4a5158", sunk: "#9a9a96" },
};
type Palette = (typeof palettes)["dark"];
const shard: Record<string, string> = { critical: "#fe422e", high: "#ff8a4c", medium: "#f2c14e", low: "#8fb3c9", informational: "#8e8a82" };

/** The fin of the mark, centred on its base. */
const finGeometry = (() => {
  const s = new THREE.Shape();
  s.moveTo(-28, 0);
  s.bezierCurveTo(-12, 6, -6, 42, 24, 53);
  s.bezierCurveTo(12, 39, 11, 13, 28, 0);
  s.lineTo(28, -14);
  s.lineTo(-28, -14);
  const g = new THREE.ExtrudeGeometry(s, { depth: 3, bevelEnabled: true, bevelSize: 1.4, bevelThickness: 1.8, bevelSegments: 2, curveSegments: 14 });
  g.translate(0, 0, -1.5);
  g.scale(0.0145, 0.0145, 0.0145);
  return g;
})();
const wakeGeometry = (() => {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-0.2, 0, 0, 1.9, 0, 0.42, 1.9, 0, 0.34, -0.2, 0, 0, 1.9, 0, -0.34, 1.9, 0, -0.42], 3));
  return g;
})();
const shardGeometry = new THREE.ConeGeometry(0.085, 0.62, 4);

function Water({ p, clock }: { p: Palette; clock: { t: number } }) {
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        uniforms: { t: { value: 0 }, deep: { value: new THREE.Color(p.deep) }, crest: { value: new THREE.Color(p.crest) }, fog: { value: new THREE.Color(p.fog) } },
        vertexShader: `
          uniform float t; varying float h; varying vec3 w; varying vec3 n;
          float wave(vec2 q){ return .13*sin(q.x*.55+t*.7)+.1*sin(q.y*.75-t*.55+q.x*.2)+.05*sin((q.x+q.y)*1.7+t*1.3); }
          void main(){
            vec4 q = modelMatrix*vec4(position,1.); h = wave(q.xz); q.y += h; w = q.xyz;
            float e=.12; n = normalize(vec3(wave(q.xz-vec2(e,0.))-wave(q.xz+vec2(e,0.)), 2.*e, wave(q.xz-vec2(0.,e))-wave(q.xz+vec2(0.,e))));
            gl_Position = projectionMatrix*viewMatrix*q;
          }`,
        fragmentShader: `
          uniform vec3 deep, crest, fog; uniform float t; varying float h; varying vec3 w; varying vec3 n;
          void main(){
            vec3 v = normalize(cameraPosition-w);
            float rim = pow(1.-max(dot(n,v),0.),3.);
            float slope = smoothstep(.0,.22,1.-n.y*n.y*n.y);
            float level = h*22.; float line = 1.-smoothstep(0.,1.4,abs(fract(level)-.5)/max(fwidth(level),.001));
            vec3 c = mix(deep, crest, clamp(slope*.45+rim*.35+smoothstep(.08,.28,h)*.35,0.,1.));
            c = mix(c, crest, line*.35);
            c = mix(c, fog, smoothstep(13.,34.,length(w-cameraPosition)*.8));
            gl_FragColor = vec4(c,1.);
            #include <colorspace_fragment>
          }`,
      }),
    [p],
  );
  useEffect(() => () => material.dispose(), [material]);
  useFrame(() => {
    material.uniforms.t.value = clock.t;
  });
  return (
    <mesh rotation-x={-Math.PI / 2} material={material}>
      <planeGeometry args={[110, 60, 260, 150]} />
    </mesh>
  );
}

function FinMesh({ fin, center, p, clock, selected, onSelect }: { fin: Fin; center: [number, number]; p: Palette; clock: { t: number }; selected: boolean; onSelect: () => void }) {
  const group = useRef<THREE.Group>(null);
  const wake = useRef<THREE.Mesh>(null);
  const s = useRef({ angle: fin.phase, speed: 0, energy: 0, calls: fin.agent.calls, sink: fin.mood === "sink" ? 1 : 0, last: 0 });
  const color = fin.mood === "wait" ? p.wait : fin.mood === "sink" ? (fin.failed ? p.accent : p.sunk) : selected ? p.accent : p.fin;

  // New tool calls and answers make the fin swim faster for a while.
  useEffect(() => {
    s.current.energy = Math.min(1, s.current.energy + 0.35 * Math.max(0, fin.agent.calls - s.current.calls));
    s.current.calls = fin.agent.calls;
  }, [fin.agent.calls]);

  useFrame((_, raw) => {
    const g = group.current;
    if (!g) return;
    const dt = clock.t === s.current.last ? 0 : Math.min(raw, 0.1);
    s.current.last = clock.t;
    const v = s.current;
    v.energy *= Math.exp(-dt / 4);
    const want = fin.mood === "swim" ? (0.35 + 1.5 * v.energy) / fin.radius : fin.mood === "sink" ? 0.1 / fin.radius : 0;
    v.speed += (want - v.speed) * Math.min(1, dt * 2);
    v.angle += v.speed * dt;
    v.sink += ((fin.mood === "sink" ? 1 : 0) - v.sink) * (dt ? Math.min(1, dt * 0.8) : 1);
    const x = center[0] + Math.cos(v.angle) * fin.radius;
    const z = center[1] + Math.sin(v.angle) * fin.radius;
    g.position.set(x, waveHeight(x, z, clock.t) - v.sink * 0.62 * fin.size, z);
    g.rotation.set(0, -v.angle + Math.PI / 2, Math.sin(clock.t * 1.4 + fin.phase) * 0.04);
    if (wake.current) (wake.current.material as THREE.MeshBasicMaterial).opacity = Math.min(0.5, v.speed * 1.6) * (1 - v.sink);
  });

  return (
    <group
      ref={group}
      scale={fin.size}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onPointerOver={() => (document.body.style.cursor = "pointer")}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      {/* The mark leans right; swimming goes the other way, so it is mirrored. */}
      <mesh geometry={finGeometry} rotation-y={Math.PI}>
        <meshStandardMaterial color={color} roughness={0.55} />
      </mesh>
      <mesh ref={wake} geometry={wakeGeometry} position-y={0.05} rotation-y={Math.PI}>
        <meshBasicMaterial color={p.fin} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {/* A larger invisible target for the pointer. */}
      <mesh position-y={0.35} visible={false}>
        <sphereGeometry args={[0.6, 8, 8]} />
      </mesh>
      {(selected || fin.mood === "wait") && (
        <Label y={1.15} passive>
          <span className="rounded-md bg-kumo-canvas/85 px-2 py-0.5 text-[13px] font-medium whitespace-nowrap text-kumo-default">{fin.agent.name}</span>
        </Label>
      )}
    </group>
  );
}

function Target({ run, center, p, clock, label, onSelect }: { run: Run; center: [number, number]; p: Palette; clock: { t: number }; label: boolean; onSelect: () => void }) {
  const body = useRef<THREE.Group>(null);
  const pulse = useRef<THREE.Mesh>(null);
  const shards = severities.flatMap((sev) => Array.from({ length: Math.min(12, run.findings[sev] ?? 0) }, () => sev)).slice(0, 28);
  const count = Object.values(run.findings).reduce<number>((a, b) => a + (b ?? 0), 0);
  const hit = useRef({ count, at: -10 });
  if (count > hit.current.count) hit.current = { count, at: clock.t };

  useFrame(() => {
    if (body.current) body.current.position.y = waveHeight(center[0], center[1], clock.t);
    if (pulse.current) {
      const age = (clock.t - hit.current.at) / 1.6; // one ring for each new finding
      pulse.current.visible = age < 1;
      pulse.current.scale.setScalar(0.6 + Math.max(0, age) * 5);
      (pulse.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.8 * (1 - age));
    }
  });
  return (
    <group position={[center[0], 0, center[1]]}>
      <group ref={body} onClick={onSelect}>
        <mesh position-y={0.35} rotation-y={0.6}>
          <cylinderGeometry args={[0.16, 0.62, 2.1, 6]} />
          <meshStandardMaterial color={p.rock} roughness={0.8} flatShading />
        </mesh>
        {shards.map((sev, i) => {
          const a = i * 2.4;
          const y = 1.15 - (i / 28) * 0.95;
          const r = 0.3 + (1.15 - y) * 0.24;
          return (
            <mesh key={i} geometry={shardGeometry} position={[Math.cos(a) * r, y, Math.sin(a) * r]} rotation={[0, -a, -1.15]}>
              <meshStandardMaterial color={shard[sev]} emissive={shard[sev]} emissiveIntensity={0.35} roughness={0.4} />
            </mesh>
          );
        })}
      </group>
      <mesh ref={pulse} rotation-x={-Math.PI / 2} position-y={0.25} visible={false}>
        <ringGeometry args={[0.96, 1, 64]} />
        <meshBasicMaterial color={p.accent} transparent depthTest={false} />
      </mesh>
      {rings.map((r) => (
        <mesh key={r} rotation-x={-Math.PI / 2} position-y={0.05} renderOrder={1}>
          <ringGeometry args={[r - 0.008, r + 0.008, 96]} />
          <meshBasicMaterial color={p.ring} transparent opacity={0.32} depthTest={false} />
        </mesh>
      ))}
      {label && (
        <Label y={2.3}>
          <button tabIndex={-1} onClick={onSelect} className="max-w-52 truncate rounded-md bg-kumo-canvas/85 px-2.5 py-1 text-[13px] font-medium whitespace-nowrap text-kumo-default">
            {run.target || run.name}
          </button>
        </Label>
      )}
    </group>
  );
}

function Camera({ count }: { count: number }) {
  const { camera, size } = useThree();
  useEffect(() => {
    const aspect = size.width / size.height;
    const half = (count - 1) * 6.25 + 6.2;
    const d = Math.max(8.2, half / Math.tan((camera as THREE.PerspectiveCamera).fov * (Math.PI / 360)) / Math.max(0.6, aspect));
    camera.position.set(0, d * 0.5, d * 0.92);
    camera.lookAt(0, 0.2, 0);
  }, [camera, count, size.width, size.height]);
  return null;
}

export default function SeaScene({ runs, selected, onSelect, dark, still, awake }: SeaProps) {
  const p = palettes[dark ? "dark" : "light"];
  const clock = useRef({ t: 3 }).current;
  const single = runs.length === 1;
  return (
    <Canvas
      aria-hidden
      dpr={[1, 1.75]}
      camera={{ fov: 34, near: 0.1, far: 90, position: [0, 6, 11] }}
      frameloop={!awake ? "never" : still ? "demand" : "always"}
      style={{ touchAction: "pan-y" }}
    >
      <color attach="background" args={[p.fog]} />
      <ambientLight intensity={dark ? 0.7 : 1.5} />
      <directionalLight position={[-6, 9, 5]} intensity={dark ? 2.4 : 2} />
      <Tick clock={clock} still={still} />
      <Camera count={Math.max(1, runs.length)} />
      <Water p={p} clock={clock} />
      {runs.map((run, i) => {
        const center = place(i, runs.length);
        return (
          <group key={run.name}>
            <Target run={run} center={center} p={p} clock={clock} label={!single} onSelect={() => onSelect(run.name)} />
            {fins(run).map((f) => (
              <FinMesh key={f.agent.name} fin={f} center={center} p={p} clock={clock} selected={single && selected === f.agent.name} onSelect={() => onSelect(run.name, f.agent.name)} />
            ))}
          </group>
        );
      })}
      <OrbitControls makeDefault enablePan={false} enableZoom={false} minPolarAngle={0.55} maxPolarAngle={1.32} enableDamping={!still} />
    </Canvas>
  );
}

function Tick({ clock, still }: { clock: { t: number }; still: boolean }) {
  useFrame((_, dt) => {
    if (!still) clock.t += Math.min(dt, 0.1);
  }, -1);
  return null;
}

/** An HTML label above a mark. Html would start a second React root in the same
 *  element when the canvas connects its events, and throw, so wait for that. */
function Label({ y, passive, children }: { y: number; passive?: boolean; children: React.ReactNode }) {
  const connected = useThree((s) => s.events.connected);
  if (!connected) return null;
  return (
    <Html center position={[0, y, 0]} zIndexRange={[5, 0]} style={passive ? { pointerEvents: "none" } : undefined}>
      {children}
    </Html>
  );
}
