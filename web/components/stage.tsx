"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import type { Fin } from "@/lib/fins";
import { useDark } from "@/lib/theme";

const FinsScene = dynamic(() => import("./fins-scene"), { ssr: false });
const HuntScene = dynamic(() => import("./hunt-scene"), { ssr: false });

const useMedia = (query: string) =>
  useSyncExternalStore(
    (f) => {
      const m = matchMedia(query);
      m.addEventListener("change", f);
      return () => m.removeEventListener("change", f);
    },
    () => matchMedia(query).matches,
    () => false,
  );

class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

let webgl: boolean | undefined;
function hasWebgl() {
  if (webgl === undefined) {
    const gl = document.createElement("canvas").getContext("webgl2");
    webgl = !!gl;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return webgl;
}

export type SceneMode = { dark: boolean; still: boolean; awake: boolean };

/** Hosts a 3D scene: hidden from screen readers, asleep off screen, and simply missing without WebGL. */
export function Stage({ className, scene }: { className: string; scene: (mode: SceneMode) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const dark = useDark();
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const [awake, setAwake] = useState(true);
  const [ok, setOk] = useState<boolean>();

  useEffect(() => {
    setOk(hasWebgl());
    if (!box.current) return;
    const o = new IntersectionObserver(([e]) => setAwake(e.isIntersecting));
    o.observe(box.current);
    return () => o.disconnect();
  }, []);

  if (ok === false) return null;
  return (
    <div ref={box} aria-hidden className={`no-print overflow-hidden ${className}`}>
      <Quiet>{ok && scene({ dark, still, awake })}</Quiet>
    </div>
  );
}

/** Draws each fin in the element with its id in data-fin. `cells` must be positioned and hold this too. */
export function Fins({ fins, cells }: { fins: Fin[]; cells: RefObject<HTMLElement | null> }) {
  return fins.length > 0 && <Stage className="pointer-events-none absolute inset-0" scene={(mode) => <FinsScene fins={fins} cells={cells} {...mode} />} />;
}

/** The login picture: a great white hunting small pirate ships. */
export function Hunt({ className }: { className: string }) {
  return <Stage className={className} scene={(mode) => <HuntScene {...mode} />} />;
}
