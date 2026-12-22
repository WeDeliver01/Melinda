"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { adminSignInAction } from "@/admin/auth-actions";
import { Button } from "@/ui/button";
import { Field, Input } from "@/ui/form";

export function LoginForm() {
  const router = useRouter();
  // Kept in memory between the two steps, so nothing half signed-in is stored on the server.
  const [pending, setPending] = useState<{ email: string; password: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(input: { email: string; password: string; code?: string }) {
    setBusy(true);
    setError(null);
    try {
      const r = await adminSignInAction(input);
      if (r.status === "error") return setError(r.message);
      if (r.status === "code") return setPending({ email: input.email, password: input.password });
      router.replace("/admin");
      router.refresh();
    } catch {
      setError("We could not reach the store. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  if (pending) {
    return (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit({ ...pending, code: String(new FormData(e.currentTarget).get("code")) });
        }}
        className="mt-8 space-y-5"
      >
        <Field label="Authenticator code" htmlFor="code" error={error ?? undefined}>
          <Input
            id="code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            required
            pattern="[0-9 ]{6,7}"
          />
        </Field>
        <Button type="submit" className="w-full" size="lg" disabled={busy}>
          {busy ? "Checking" : "Verify"}
        </Button>
      </form>
    );
  }

  return (
    <form
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        submit({ email: String(form.get("email")), password: String(form.get("password")) });
      }}
      className="mt-8 space-y-5"
    >
      <Field label="Email" htmlFor="email">
        <Input id="email" name="email" type="email" autoComplete="username" required autoFocus />
      </Field>
      <Field label="Password" htmlFor="password" error={error ?? undefined}>
        <Input id="password" name="password" type="password" autoComplete="current-password" required />
      </Field>
      <Button type="submit" className="w-full" size="lg" disabled={busy}>
        {busy ? "Signing in" : "Sign in"}
      </Button>
    </form>
  );
}
