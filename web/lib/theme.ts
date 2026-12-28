"use client";

import { useSyncExternalStore } from "react";

export type Theme = "system" | "light" | "dark";

export const getTheme = (): Theme => {
  try {
    return (localStorage.theme as Theme) ?? "system";
  } catch {
    return "system";
  }
};

export function setTheme(t: Theme) {
  try {
    if (t === "system") localStorage.removeItem("theme");
    else localStorage.theme = t;
  } catch {
    return; // storage is blocked, so the system setting stays
  }
  window.dispatchEvent(new Event("storage"));
}

const watch = (f: () => void) => {
  const o = new MutationObserver(f);
  o.observe(document.documentElement, { attributeFilter: ["data-mode"] });
  return () => o.disconnect();
};
export const useDark = () => useSyncExternalStore(watch, () => document.documentElement.dataset.mode === "dark", () => false);
