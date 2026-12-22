"use client";

import { useState, useTransition } from "react";
import { Button } from "@/ui/button";
import { signInWithLinkAction } from "../account-actions";

export function LinkSignIn({ token, next }: { token: string; next: string }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  return (
    <div className="mt-8 space-y-4">
      <Button
        size="lg"
        className="w-full"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await signInWithLinkAction(token, next);
            if (r.redirect) window.location.assign(r.redirect);
            else setMessage(r.message);
          })
        }
      >
        {pending ? "Signing in" : "Sign in"}
      </Button>
      {message ? (
        <p role="alert" className="text-danger">
          {message}
        </p>
      ) : null}
    </div>
  );
}
