"use client";

import { useEffect } from "react";

/** Sends one anonymous view event. Visits are counted once per browser tab session. */
export function Track({
  type,
  productId,
}: {
  type: "visit" | "product_view" | "checkout_start";
  productId?: string;
}) {
  useEffect(() => {
    if (type === "visit") {
      if (sessionStorage.getItem("mk_visit")) return;
      sessionStorage.setItem("mk_visit", "1");
    }
    const body = JSON.stringify({ type, productId, path: location.pathname });
    if (!navigator.sendBeacon?.("/api/events", new Blob([body], { type: "application/json" }))) {
      fetch("/api/events", {
        method: "POST",
        body,
        headers: { "content-type": "application/json" },
        keepalive: true,
      }).catch(() => {});
    }
  }, [type, productId]);
  return null;
}
