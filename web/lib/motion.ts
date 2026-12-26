"use client";

import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { useRef } from "react";

gsap.registerPlugin(useGSAP);
gsap.defaults({ ease: "power3.out", duration: 0.45 });

export { gsap, useGSAP };
export const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Brings in the [data-reveal] parts of a page one after the other, once for each key. */
export function useReveal<T extends HTMLElement>(key: unknown = true) {
  const ref = useRef<T>(null);
  useGSAP(
    () => {
      const parts = gsap.utils.toArray<HTMLElement>("[data-reveal]", ref.current);
      // Opacity, not visibility: a hidden field could not take the focus.
      if (key && parts.length && !still()) gsap.from(parts, { y: 14, opacity: 0, stagger: 0.05, clearProps: "transform,opacity" });
    },
    { scope: ref, dependencies: [key] },
  );
  return ref;
}

/** Slides the children of a list to their new places when the order changes, and fades new ones in. */
export function useReorder<T extends HTMLElement>(order: string) {
  const ref = useRef<T>(null);
  const tops = useRef<Map<string, number>>(undefined);
  useGSAP(
    () => {
      const before = tops.current;
      const rows = gsap.utils.toArray<HTMLElement>("[data-row]", ref.current);
      tops.current = new Map(rows.map((r) => [r.dataset.row!, r.offsetTop]));
      if (!before || still()) return;
      for (const r of rows) {
        const was = before.get(r.dataset.row!);
        if (was === undefined) gsap.from(r, { opacity: 0, x: -10, clearProps: "transform,opacity" });
        else if (was !== r.offsetTop) gsap.from(r, { y: was - r.offsetTop, duration: 0.55, ease: "power3.inOut", clearProps: "transform" });
      }
    },
    { scope: ref, dependencies: [order] },
  );
  return ref;
}
