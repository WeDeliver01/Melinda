"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { confirmTwoStepAction, startTwoStepAction, stopTwoStepAction } from "@/admin/auth-actions";
import { ReauthDialog } from "@/admin/reauth-dialog";
import { Button } from "@/ui/button";
import { Field, Input } from "@/ui/form";
import { Badge } from "@/ui/surface";

export function TwoFactor({ enabled }: { enabled: boolean }) {
  const router = useRouter();
  const [enroll, setEnroll] = useState<{ qr: string; secret: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** What to run again once the password is confirmed. */
  const [retry, setRetry] = useState<"start" | "stop" | null>(null);

  async function start() {
    setBusy(true);
    setError(null);
    const r = await startTwoStepAction();
    setBusy(false);
    if (r.status === "reauth") setRetry("start");
    else if (r.status === "error") setError(r.message);
    else setEnroll({ qr: r.qr, secret: r.secret });
  }

  async function verify(form: FormData) {
    setBusy(true);
    setError(null);
    const r = await confirmTwoStepAction(String(form.get("code")));
    setBusy(false);
    if (r.status === "error") return setError(r.message);
    setEnroll(null);
    router.refresh();
  }

  async function stop() {
    setBusy(true);
    setError(null);
    const r = await stopTwoStepAction();
    setBusy(false);
    if (r.status === "reauth") setRetry("stop");
    else if (r.status === "error") setError(r.message);
    else router.refresh();
  }

  const reauth = (
    <ReauthDialog
      open={retry !== null}
      onCancel={() => setRetry(null)}
      onConfirmed={() => {
        const again = retry;
        setRetry(null);
        if (again === "stop") stop();
        else start();
      }}
    />
  );

  if (enabled) {
    return (
      <div className="flex items-center justify-between">
        <Badge tone="success">On</Badge>
        <Button
          variant="danger"
          size="sm"
          onClick={() => confirm("Turn off two-factor authentication?") && stop()}
          disabled={busy}
        >
          Turn off
        </Button>
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        {reauth}
      </div>
    );
  }

  if (enroll) {
    return (
      <form action={verify} className="grid grid-cols-1 gap-6 sm:grid-cols-[180px_1fr]">
        {/* biome-ignore lint/performance/noImgElement: data URL, nothing to optimise */}
        <img
          src={enroll.qr}
          alt="QR code for your authenticator app"
          className="h-44 w-44 rounded-[var(--radius-md)] border border-line p-2"
        />
        <div className="space-y-4">
          <p className="text-sm text-muted">
            Scan the code with your authenticator app, or enter this key:{" "}
            <code className="text-ink">{enroll.secret}</code>
          </p>
          <Field label="6-digit code" htmlFor="totp-code" error={error ?? undefined}>
            <Input
              id="totp-code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              className="max-w-40"
            />
          </Field>
          <Button type="submit" disabled={busy}>
            Turn on
          </Button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex items-center justify-between">
      <Badge tone="warning">Off</Badge>
      <div className="flex items-center gap-3">
        {error ? <p className="text-sm text-danger">{error}</p> : null}
        <Button onClick={start} disabled={busy}>
          Set up
        </Button>
        {reauth}
      </div>
    </div>
  );
}
