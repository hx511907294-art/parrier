"use client";

import { useRef } from "react";
import { gsap, still, useGSAP } from "@/lib/motion";

/** A number that counts to its new value. */
export function Count({ value, format = (v) => String(Math.round(v)) }: { value: number; format?: (v: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef(value);
  useGSAP(
    () => {
      // The text node is React's own, so only its value may change.
      const text = ref.current?.firstChild;
      if (!text || shown.current === value) return;
      if (still()) {
        shown.current = value;
        return;
      }
      const at = { v: shown.current };
      gsap.to(at, {
        v: value,
        duration: 0.8,
        onUpdate: () => {
          shown.current = at.v;
          text.nodeValue = format(at.v);
        },
      });
    },
    { dependencies: [value] },
  );
  return (
    <span ref={ref} className="tabular-nums">
      {format(value)}
    </span>
  );
}
