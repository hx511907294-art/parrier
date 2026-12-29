"use client";

import { Button } from "@cloudflare/kumo";
import { useState } from "react";
import { api } from "@/lib/api";
import { useReveal } from "@/lib/motion";
import { Mark } from "./mark";
import { Hunt } from "./stage";
import { ErrorText, Input, useAction } from "./ui";

export function AuthScreen({ setup, onDone }: { setup: boolean; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState("");
  const [mismatch, setMismatch] = useState(false);
  const action = useAction();
  const form = useReveal<HTMLFormElement>();

  return (
    <main className="grid min-h-[100dvh] min-[520px]:grid-cols-[minmax(17rem,1fr)_minmax(0,1.35fr)]">
      <form
        ref={form}
        className="grid w-full max-w-md content-center gap-5 justify-self-center p-6 md:p-10"
        onSubmit={async (e) => {
          e.preventDefault();
          if (setup && password !== again) return setMismatch(true);
          setMismatch(false);
          if (await action.run(() => api("POST", setup ? "/setup" : "/login", setup ? { password, code } : { password }))) onDone();
        }}
      >
        <div data-reveal>
          <Mark className="h-12" />
        </div>
        <div data-reveal>
          <h1 className="text-2xl font-semibold">{setup ? "Set the password" : "Log in to Parrier"}</h1>
          {setup && <p className="mt-1 text-kumo-subtle">You will use it to log in from any device.</p>}
        </div>
        <div data-reveal className="grid gap-5">
          {setup && (
            <Input
              label="Setup code"
              mono
              required
              autoFocus
              autoComplete="off"
              hint="The terminal shows it. Run parrier web status on the machine that hosts the dashboard to see it again."
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          )}
          <Input
            label="Password"
            type="password"
            required
            autoFocus={!setup}
            minLength={setup ? 12 : undefined}
            autoComplete={setup ? "new-password" : "current-password"}
            hint={setup ? "At least 12 characters. Whoever has it can start scans from this machine." : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {setup && <Input label="Password again" type="password" required autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />}
          <ErrorText>{mismatch ? "The two passwords are different." : action.error}</ErrorText>
          <Button type="submit" variant="primary" size="lg" className="w-full justify-center" loading={action.busy}>
            {setup ? "Set password" : "Log in"}
          </Button>
        </div>
        {!setup && (
          <p data-reveal className="text-[13px] text-kumo-subtle">
            Forgot it? Run <code className="font-mono">parrier web reset-password</code> on the machine that hosts the dashboard.
          </p>
        )}
      </form>
      <Hunt className="sticky top-0 h-[100dvh] max-[519px]:hidden" />
    </main>
  );
}
