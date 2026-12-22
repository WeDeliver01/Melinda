"use client";

import { useState } from "react";
import { Button } from "@/ui/button";
import { requestSignInAction, signInWithCodeAction } from "../account-actions";

const inputCls =
  "h-12 w-full rounded-[var(--radius-md)] border border-line bg-paper px-3.5 text-[15px] placeholder:text-muted/70 focus:border-ink focus:outline-none";

export function SignInForm({ next, error }: { next: string; error?: string }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState<string | undefined>(error);
  const [busy, setBusy] = useState(false);

  async function sendLink(form: FormData) {
    const value = String(form.get("email") ?? "").trim();
    setBusy(true);
    setMessage(undefined);
    const r = await requestSignInAction(value, next);
    setBusy(false);
    if (!r.ok) return setMessage(r.message);
    setEmail(value);
    setStep("code");
  }

  async function verify(form: FormData) {
    setBusy(true);
    setMessage(undefined);
    const r = await signInWithCodeAction(email, String(form.get("code") ?? ""), next);
    if (r.ok && r.redirect) return window.location.assign(r.redirect);
    setBusy(false);
    setMessage(r.message);
  }

  return (
    <div className="mt-10 space-y-6">
      {step === "email" ? (
        <form action={sendLink} className="space-y-4" noValidate>
          <label className="block">
            <span className="mb-1.5 block text-[13px] text-ink-soft">Email</span>
            <input
              name="email"
              type="email"
              autoComplete="email"
              required
              defaultValue={email}
              className={inputCls}
            />
          </label>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? "Sending" : "Email me a sign-in link"}
          </Button>
        </form>
      ) : (
        <form action={verify} className="space-y-4" noValidate>
          <p className="text-[15px] text-ink-soft">
            We sent a sign-in link to <span className="text-ink">{email}</span>. Open it, or enter the code
            from the email.
          </p>
          <label className="block">
            <span className="mb-1.5 block text-[13px] text-ink-soft">Code</span>
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              className={`${inputCls} tracking-[0.3em]`}
            />
          </label>
          <Button type="submit" size="lg" className="w-full" disabled={busy}>
            {busy ? "Checking" : "Sign in"}
          </Button>
          <button
            type="button"
            className="text-[14px] text-ink-soft underline"
            onClick={() => {
              setStep("email");
              setMessage(undefined);
            }}
          >
            Use a different email
          </button>
        </form>
      )}
      {message ? (
        <p role="alert" className="text-[14px] text-danger">
          {message}
        </p>
      ) : null}
    </div>
  );
}
