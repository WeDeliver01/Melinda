"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/ui/button";
import { Field, Input } from "@/ui/form";
import { confirmIdentityAction } from "./auth-actions";

/**
 * Asks the admin to prove it is still them before a sensitive change: password, then the
 * authenticator code if 2FA is enrolled. On success the session carries a fresh sign-in time and
 * the caller retries its action.
 */
export function ReauthDialog({
  open,
  onCancel,
  onConfirmed,
}: {
  open: boolean;
  onCancel: () => void;
  onConfirmed: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<"password" | "code">("password");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setStep("password");
      setPassword("");
      setError(null);
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  async function submit(form: FormData) {
    const secret = step === "password" ? String(form.get("password")) : password;
    setBusy(true);
    setError(null);
    try {
      const r = await confirmIdentityAction({
        password: secret,
        code: step === "code" ? String(form.get("code")) : undefined,
      });
      if (r.status === "error") return setError(r.message);
      if (r.status === "code") {
        setPassword(secret);
        setStep("code");
        return;
      }
      setPassword("");
      onConfirmed();
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      onCancel={onCancel}
      className="m-auto w-full max-w-sm rounded-[var(--radius-xl)] p-0 shadow-[var(--shadow-soft)] backdrop:bg-ink/30 backdrop:backdrop-blur-sm"
    >
      <form action={submit} className="space-y-5 p-7">
        <div>
          <h2 className="text-[18px] font-semibold tracking-[-0.01em]">Confirm it is you</h2>
          <p className="mt-1 text-sm text-muted">
            {step === "password"
              ? "Enter your password to change credentials."
              : "Enter the code from your authenticator app."}
          </p>
        </div>
        {step === "password" ? (
          <Field label="Password" htmlFor="reauth-password" error={error ?? undefined}>
            <Input
              id="reauth-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              autoFocus
            />
          </Field>
        ) : (
          <Field label="Code" htmlFor="reauth-code" error={error ?? undefined}>
            <Input
              id="reauth-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              autoFocus
            />
          </Field>
        )}
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Checking" : "Confirm"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
