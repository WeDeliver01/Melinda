"use client";

import { useActionState, useEffect } from "react";
import { reorderAction } from "../account-actions";
import { idleStore } from "../action-state";

export function ReorderButton({ orderId }: { orderId: string }) {
  const [state, action, pending] = useActionState(reorderAction.bind(null, orderId), idleStore);
  useEffect(() => {
    if (state.redirect) window.location.assign(state.redirect);
  }, [state]);
  return (
    <form action={action} className="flex flex-col items-start gap-1 sm:items-end">
      <button
        type="submit"
        disabled={pending}
        className="inline-flex h-11 items-center bg-gold hover:bg-gold-deep px-5 heading-small text-paper disabled:opacity-40"
      >
        {pending ? "Adding" : "Order again"}
      </button>
      {state.message && !state.redirect ? (
        <p className={`max-w-xs text-[13px] ${state.ok ? "text-ink-soft" : "text-danger"}`}>
          {state.message}{" "}
          {state.ok ? (
            <a href="/cart" className="underline">
              View bag
            </a>
          ) : null}
        </p>
      ) : null}
    </form>
  );
}
