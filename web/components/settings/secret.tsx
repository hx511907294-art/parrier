"use client";

import { Button } from "@cloudflare/kumo";
import type { ReactNode } from "react";
import { SAVED } from "@/lib/api";
import { Input } from "../ui";

/** A secret field: a saved value is kept until something else is typed. */
export function Secret({ value, onChange, ...p }: { label: string; hint?: ReactNode; placeholder?: string; value: string; onChange: (v: string) => void }) {
  const saved = value === SAVED;
  return (
    <div className="flex items-start gap-2">
      <Input
        {...p}
        className="min-w-0 flex-1"
        type="password"
        mono
        autoComplete="off"
        value={saved ? "" : value}
        placeholder={saved ? "Saved" : p.placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {saved && (
        <Button className="mt-7" variant="ghost" onClick={() => onChange("")}>
          Remove
        </Button>
      )}
    </div>
  );
}
