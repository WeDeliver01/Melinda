"use client";

import { useActionState, useState } from "react";
import { buttonClass } from "@/ui/button";
import { cn } from "@/ui/cn";
import { idleStore } from "./action-state";
import { fieldClass, TextField } from "./field";
import { PhotoUpload } from "./photo-upload";
import { requestQuoteAction } from "./quote-actions";

export const OCCASIONS = ["Wedding", "Birthday", "Baby shower", "Corporate event", "Other"] as const;

export function QuoteForm({ occasion: initial }: { occasion?: string }) {
  const [state, action, pending] = useActionState(requestQuoteAction, idleStore);
  const [photos, setPhotos] = useState<string[]>([]);
  // Kept here because React clears uncontrolled fields after a form action, even a refused one.
  const [v, setV] = useState({
    name: "",
    email: "",
    phone: "",
    occasion: (OCCASIONS as readonly string[]).includes(initial ?? "") ? initial! : "",
    neededBy: "",
    guests: "",
    venue: "",
    details: "",
  });
  const e = state.fieldErrors ?? {};
  const bind = (name: keyof typeof v) => ({
    name,
    value: v[name],
    onChange: (ev: { target: { value: string } }) => setV({ ...v, [name]: ev.target.value }),
  });

  if (state.ok) {
    return (
      <div className="bg-mist px-8 py-12 text-center" role="status">
        <p className="heading-page">Thank you</p>
        <p className="mt-3 text-[15px]">
          Your enquiry {/^[A-Z]+-/.test(state.message) ? `${state.message} ` : ""}has reached us. We have
          emailed you a copy and will be in touch soon.
        </p>
      </div>
    );
  }

  return (
    <form action={action} className="space-y-5" noValidate>
      <div aria-hidden="true" className="absolute -left-[9999px]">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <input type="hidden" name="photoIds" value={photos.join(",")} />
      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <TextField label="Your name" autoComplete="name" required error={e.name} {...bind("name")} />
        <TextField
          label="Mobile number"
          type="tel"
          autoComplete="tel"
          required
          error={e.phone}
          {...bind("phone")}
        />
        <TextField
          label="Email"
          type="email"
          autoComplete="email"
          required
          error={e.email}
          className="sm:col-span-2"
          {...bind("email")}
        />
        <label className="block">
          <span className="mb-1.5 block text-[13px] text-ink-soft">Occasion</span>
          <select className={fieldClass} {...bind("occasion")}>
            <option value="">Choose</option>
            {OCCASIONS.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </label>
        <TextField label="Date" type="date" error={e.neededBy} {...bind("neededBy")} />
        <TextField label="Number of guests" inputMode="numeric" error={e.guests} {...bind("guests")} />
        <TextField label="Venue" error={e.venue} {...bind("venue")} />
      </div>
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-ink-soft">What do you have in mind?</span>
        <textarea
          rows={6}
          maxLength={4000}
          aria-invalid={e.details ? true : undefined}
          placeholder="Colours, flavours, tiers, flowers, budget"
          className={cn(fieldClass, "h-auto py-3")}
          {...bind("details")}
        />
        {e.details ? <span className="mt-1 block text-[12px] text-danger">{e.details}</span> : null}
      </label>
      <div>
        <p className="mb-1.5 text-[13px] text-ink-soft">Photos of cakes you love (optional)</p>
        <PhotoUpload value={photos} onChange={setPhotos} max={6} label="Photos of cakes you love" />
      </div>
      <button type="submit" disabled={pending} className={buttonClass("brand", "lg", "w-full sm:w-auto")}>
        {pending ? "Sending..." : "Send enquiry"}
      </button>
      {!state.ok && state.message ? (
        <p role="alert" className="text-[14px] text-danger">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
