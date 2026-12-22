"use client";

import Link from "next/link";
import { type ReactNode, useActionState, useCallback, useEffect, useRef, useState } from "react";
import type { Address } from "@/db/schema/commerce";
import { formatDay, formatSlot, weekdayOf } from "@/server/fulfilment/calendar";
import { buttonClass } from "@/ui/button";
import { cn } from "@/ui/cn";
import { formatMoney } from "@/ui/format";
import { SubmissionKey, useSubmissionKey } from "@/ui/submission-key";
import { idleStore } from "./action-state";
import { AddressSearch } from "./address-search";
import {
  type DeliveryResult,
  deliveryOptionsAction,
  placeOrderAction,
  saveContactAction,
} from "./checkout-actions";
import { DatePicker } from "./date-picker";
import { fieldClass, TextField } from "./field";

type Option = DeliveryResult["options"][number];
type AddressFields = Record<string, string>;

export interface CheckoutSchedule {
  days: string[];
  /** Times by weekday. */
  slots: Record<string, string[]>;
  leadDays: number;
}

export interface CheckoutProps {
  provinces: readonly string[];
  paymentMethods: { method: string; label: string; detail: string }[];
  /** Null when that way of getting the order is not offered for this bag. */
  delivery: CheckoutSchedule | null;
  collection: (CheckoutSchedule & { area: string }) | null;
  subtotalCents: number;
  discountCents: number;
  vatRatePercent: number | null;
  initial: {
    email: string;
    firstName: string;
    lastName: string;
    phone: string;
    whatsappOptIn: boolean;
    address: AddressFields | null;
  };
  summary: ReactNode;
  /** Set when a customer is signed in: their email is fixed to the account. */
  signedInEmail?: string;
  savedAddresses?: { id: string; address: Address }[];
}

const NO_ADDRESS: AddressFields = {
  line1: "",
  line2: "",
  suburb: "",
  city: "",
  province: "",
  postalCode: "",
  company: "",
};
const h2 = "heading-section mb-5";
const card = "flex cursor-pointer items-start gap-3 border p-4 text-[14px]";

/** Everything after the street line. The same fields serve delivery and billing. */
function AddressRest({
  prefix,
  value,
  onChange,
  provinces,
  errors,
}: {
  prefix: string;
  value: AddressFields;
  onChange: (v: AddressFields) => void;
  provinces: readonly string[];
  errors: Record<string, string>;
}) {
  const bind = (k: string) => ({
    name: `${prefix}.${k}`,
    value: value[k] ?? "",
    error: errors[`${prefix}.${k}`],
    onChange: (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value }),
  });
  const provinceError = errors[`${prefix}.province`];
  return (
    <>
      <TextField
        label="Complex, unit or venue name (optional)"
        autoComplete="address-line2"
        className="sm:col-span-2"
        {...bind("line2")}
      />
      <TextField label="Suburb" {...bind("suburb")} />
      <TextField label="City or town" autoComplete="address-level2" {...bind("city")} />
      <label className="block">
        <span className="mb-1.5 block text-[13px] text-ink-soft">Province</span>
        <select
          name={`${prefix}.province`}
          value={value.province}
          onChange={(e) => onChange({ ...value, province: e.target.value })}
          className={fieldClass}
          aria-invalid={provinceError ? true : undefined}
        >
          <option value="">Choose</option>
          {provinces.map((pr) => (
            <option key={pr} value={pr}>
              {pr}
            </option>
          ))}
        </select>
        {provinceError ? <span className="mt-1 block text-[12px] text-danger">{provinceError}</span> : null}
      </label>
      <TextField
        label="Postal code"
        inputMode="numeric"
        autoComplete="postal-code"
        maxLength={4}
        {...bind("postalCode")}
        onChange={(e) => onChange({ ...value, postalCode: e.target.value.replace(/\D/g, "") })}
      />
    </>
  );
}

function Check({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-start gap-3 text-[14px]">
      <input
        type="checkbox"
        name={name}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 accent-gold"
      />
      <span>{children}</span>
    </label>
  );
}

export function CheckoutForm(p: CheckoutProps) {
  const [state, action, pending] = useActionState(placeOrderAction, idleStore);
  const submissionKey = useSubmissionKey(state);
  const [type, setType] = useState<"delivery" | "pickup">(p.delivery ? "delivery" : "pickup");
  const [addr, setAddr] = useState<AddressFields>(p.initial.address ?? NO_ADDRESS);
  const [billing, setBilling] = useState<AddressFields>(NO_ADDRESS);
  const [billingDiffers, setBillingDiffers] = useState(false);
  const [recipient, setRecipient] = useState({ on: false, name: "", phone: "" });
  const [split, setSplit] = useState({ on: false, text: "" });
  const [note, setNote] = useState("");
  const [terms, setTerms] = useState(false);
  const [contact, setContact] = useState({ ...p.initial });
  const [day, setDay] = useState("");
  const [slot, setSlot] = useState("");
  const [options, setOptions] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const [deliveryMsg, setDeliveryMsg] = useState("");
  const [payment, setPayment] = useState(p.paymentMethods[0]?.method ?? "");
  const errors = state.fieldErrors ?? {};
  const seq = useRef(0);

  useEffect(() => {
    if (state.ok && state.redirect) window.location.assign(state.redirect);
  }, [state]);

  const schedule = type === "pickup" ? p.collection : p.delivery;
  const slots = day ? (schedule?.slots[weekdayOf(day)] ?? []) : [];
  const chooseType = (t: "delivery" | "pickup") => {
    setType(t);
    // Collection and delivery have different hours, so a day or time may no longer fit.
    const next = t === "pickup" ? p.collection : p.delivery;
    const keep = next?.days.includes(day) ? day : "";
    setDay(keep);
    if (!keep || !next?.slots[weekdayOf(keep)]?.includes(slot)) setSlot("");
  };
  const chooseDay = (d: string) => {
    setDay(d);
    const times = schedule?.slots[weekdayOf(d)] ?? [];
    setSlot(times.length === 1 ? times[0]! : times.includes(slot) ? slot : "");
  };

  const addressComplete = Boolean(
    addr.line1 && addr.city && addr.province && /^\d{4}$/.test(addr.postalCode ?? ""),
  );
  const nameComplete = Boolean(contact.firstName && contact.lastName && contact.phone.length >= 9);

  const fetchOptions = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    setDeliveryMsg("");
    const res = await deliveryOptionsAction({
      address:
        type === "pickup"
          ? null
          : {
              line1: addr.line1,
              city: addr.city,
              province: addr.province,
              postalCode: addr.postalCode,
              suburb: addr.suburb || undefined,
              // The price depends only on the address; the name is checked when the order is placed.
              firstName: "-",
              lastName: "-",
              phone: "000000000",
            },
    }).catch(() => ({ ok: false, message: "Delivery prices did not load. Please try again.", options: [] }));
    if (n !== seq.current) return;
    setLoading(false);
    const wanted = res.options.filter((o) => (o.method === "pickup") === (type === "pickup"));
    setOptions(wanted);
    setDeliveryMsg(
      res.message || (wanted.length ? "" : "We cannot deliver to this address. Please contact us."),
    );
  }, [addr.line1, addr.city, addr.province, addr.postalCode, addr.suburb, type]);

  useEffect(() => {
    if (type === "pickup" || addressComplete) {
      const t = setTimeout(fetchOptions, 500);
      return () => clearTimeout(t);
    }
    // Drops an answer still on its way for an address that has since changed.
    seq.current++;
    setOptions([]);
    setLoading(false);
  }, [type, addressComplete, fetchOptions]);

  const chosen = options[0];
  const quoteId = chosen?.quoteId ?? "";
  const trip = chosen?.method === "special_trip";
  const total = p.subtotalCents - p.discountCents + (chosen?.amountCents ?? 0);
  const vat = p.vatRatePercent ? Math.round((total * p.vatRatePercent) / (100 + p.vatRatePercent)) : 0;
  const deliveryText = !chosen
    ? type === "pickup"
      ? "Free"
      : "Enter your address"
    : trip
      ? "To be confirmed"
      : chosen.amountCents
        ? formatMoney(chosen.amountCents)
        : "Free";
  const todo = [
    type === "delivery" && !addressComplete ? "your delivery address" : "",
    !day ? "a date" : !slot ? "a time" : "",
    !nameComplete || !contact.email ? "your contact details" : "",
    !terms ? "the terms" : "",
  ].filter(Boolean);

  const saveContact = () => {
    if (/^\S+@\S+\.\S+$/.test(contact.email)) {
      saveContactAction({
        email: contact.email,
        firstName: contact.firstName,
        phone: contact.phone,
        whatsappOptIn: contact.whatsappOptIn,
      }).catch(() => {});
    }
  };

  return (
    <form action={action} className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_400px]" noValidate>
      <SubmissionKey value={submissionKey} />
      <div className="space-y-10">
        <section className="space-y-4">
          <h2 className={h2}>Your details</h2>
          <TextField
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={contact.email}
            readOnly={Boolean(p.signedInEmail)}
            onChange={(e) => setContact({ ...contact, email: e.target.value })}
            onBlur={saveContact}
            error={errors.email}
          />
          {p.signedInEmail ? (
            <p className="-mt-2 text-[13px] text-muted">Signed in. This order is saved to your account.</p>
          ) : (
            <p className="-mt-2 text-[13px] text-muted">
              Have an account?{" "}
              <Link href="/account/login?next=/checkout" className="underline">
                Sign in
              </Link>{" "}
              for your saved addresses, or check out as a guest.
            </p>
          )}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <TextField
              label="First name"
              name="firstName"
              autoComplete="given-name"
              required
              value={contact.firstName}
              onChange={(e) => setContact({ ...contact, firstName: e.target.value })}
              onBlur={saveContact}
              error={errors.firstName}
            />
            <TextField
              label="Last name"
              name="lastName"
              autoComplete="family-name"
              required
              value={contact.lastName}
              onChange={(e) => setContact({ ...contact, lastName: e.target.value })}
              error={errors.lastName}
            />
          </div>
          <TextField
            label="Mobile number"
            name="phone"
            type="tel"
            autoComplete="tel"
            required
            placeholder="082 123 4567"
            value={contact.phone}
            onChange={(e) => setContact({ ...contact, phone: e.target.value })}
            onBlur={saveContact}
            error={errors.phone}
          />
          <label className="flex items-start gap-3 text-[14px] text-ink-soft">
            <input
              type="checkbox"
              name="whatsappOptIn"
              checked={contact.whatsappOptIn}
              onChange={(e) => setContact({ ...contact, whatsappOptIn: e.target.checked })}
              onBlur={saveContact}
              className="mt-1 accent-gold"
            />
            Send me order updates and reminders on WhatsApp. You can stop them at any time.
          </label>
        </section>

        <section>
          <h2 className={h2}>{p.delivery && p.collection ? "Delivery or collection" : "Delivery"}</h2>
          <input type="hidden" name="deliveryType" value={type} />
          <input type="hidden" name="quoteId" value={quoteId} />
          <input type="hidden" name="fulfilDate" value={day} />
          <input type="hidden" name="fulfilSlot" value={slot} />
          {p.delivery && p.collection ? (
            <fieldset className="mb-6 grid grid-cols-2 gap-2">
              <legend className="sr-only">Delivery or collection</legend>
              {(
                [
                  ["delivery", "Deliver to me"],
                  ["pickup", "I will collect"],
                ] as const
              ).map(([key, label]) => (
                <label
                  key={key}
                  className={cn(
                    "flex h-12 cursor-pointer items-center justify-center border text-[14px] transition has-[:focus-visible]:outline-2",
                    type === key ? "border-gold bg-gold text-paper" : "border-line hover:border-gold",
                  )}
                >
                  <input
                    type="radio"
                    name="ui.type"
                    className="sr-only"
                    checked={type === key}
                    onChange={() => chooseType(key)}
                  />
                  {label}
                </label>
              ))}
            </fieldset>
          ) : null}

          {type === "pickup" ? (
            <p className="bg-mist p-4 text-[14px] leading-relaxed">
              Collect from our studio in {p.collection?.area}, free of charge. We email you the street address
              as soon as your payment is confirmed.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {p.savedAddresses && p.savedAddresses.length > 1 ? (
                <label className="block sm:col-span-2">
                  <span className="mb-1.5 block text-[13px] text-ink-soft">Saved addresses</span>
                  <select
                    className={fieldClass}
                    defaultValue=""
                    onChange={(e) => {
                      const a = p.savedAddresses?.find((x) => x.id === e.target.value)?.address;
                      if (a)
                        setAddr({
                          line1: a.line1,
                          line2: a.line2 ?? "",
                          suburb: a.suburb ?? "",
                          city: a.city,
                          province: a.province,
                          postalCode: a.postalCode,
                          company: a.company ?? "",
                        });
                    }}
                  >
                    <option value="" disabled>
                      Choose a saved address
                    </option>
                    {p.savedAddresses.map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.address.line1}, {x.address.city}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}
              <AddressSearch
                value={addr.line1 ?? ""}
                onType={(line1) => setAddr((a) => ({ ...a, line1 }))}
                onPick={(found) =>
                  setAddr((a) => ({
                    ...a,
                    // Keep what was typed when the map has no house number or street for the place.
                    line1: found.line1 || a.line1 || "",
                    suburb: found.suburb,
                    city: found.city,
                    province: p.provinces.includes(found.province) ? found.province : (a.province ?? ""),
                    postalCode: found.postalCode,
                  }))
                }
                error={errors["address.line1"]}
                inputClass={fieldClass}
              />
              <AddressRest
                prefix="address"
                value={addr}
                onChange={setAddr}
                provinces={p.provinces}
                errors={errors}
              />
              <div className="space-y-3 sm:col-span-2">
                <Check
                  name="recipientDiffers"
                  checked={recipient.on}
                  onChange={(on) => setRecipient({ ...recipient, on })}
                >
                  Someone else will receive the order
                </Check>
                {recipient.on ? (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                      label="Their name"
                      name="recipient.name"
                      value={recipient.name}
                      onChange={(e) => setRecipient({ ...recipient, name: e.target.value })}
                      error={errors["recipient.name"]}
                    />
                    <TextField
                      label="Their mobile number"
                      name="recipient.phone"
                      type="tel"
                      value={recipient.phone}
                      onChange={(e) => setRecipient({ ...recipient, phone: e.target.value })}
                      error={errors["recipient.phone"]}
                    />
                  </div>
                ) : null}
                <Check name="splitDelivery" checked={split.on} onChange={(on) => setSplit({ ...split, on })}>
                  I would like this order delivered in more than one trip
                </Check>
                {split.on ? (
                  <label className="block">
                    <span className="mb-1.5 block text-[13px] text-ink-soft">
                      Tell us what goes where and when. We will confirm it with you, and any extra delivery
                      fee.
                    </span>
                    <textarea
                      name="split"
                      rows={3}
                      maxLength={500}
                      value={split.text}
                      onChange={(e) => setSplit({ ...split, text: e.target.value })}
                      className={cn(fieldClass, "h-auto py-3")}
                    />
                  </label>
                ) : null}
              </div>
            </div>
          )}

          <div aria-live="polite" className="mt-4 space-y-2">
            {loading ? <p className="text-[14px] text-muted">Working out your delivery...</p> : null}
            {!loading && deliveryMsg ? (
              <p className={cn("text-[14px]", chosen ? "text-warning" : "text-danger")}>{deliveryMsg}</p>
            ) : null}
            {!loading && chosen && type === "delivery" ? (
              <div className="flex gap-4 border border-gold p-4 text-[14px]">
                <div className="flex-1">
                  <p>{chosen.serviceName}</p>
                  <p className="mt-1 text-[13px] leading-relaxed text-muted">{chosen.detail}</p>
                </div>
                <p className="whitespace-nowrap">
                  {deliveryText}
                  {chosen.amountCents === 0 && chosen.listAmountCents > 0 ? (
                    <s className="ml-2 text-muted">{formatMoney(chosen.listAmountCents)}</s>
                  ) : null}
                </p>
              </div>
            ) : null}
            {errors.quoteId ? <p className="text-[13px] text-danger">{errors.quoteId}</p> : null}
          </div>
        </section>

        <section>
          <h2 className={h2}>{type === "pickup" ? "Collection date" : "Delivery date"}</h2>
          {schedule ? (
            <div className="grid items-start gap-5 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <DatePicker key={type} days={schedule.days} value={day} onChange={chooseDay} />
              <div>
                {day ? (
                  <fieldset className="space-y-2">
                    <legend className="mb-3 text-[14px]">{formatDay(day)}</legend>
                    {slots.map((s) => (
                      <label
                        key={s}
                        className={cn(
                          card,
                          "items-center",
                          slot === s ? "border-gold bg-mist" : "border-line",
                        )}
                      >
                        <input
                          type="radio"
                          name="ui.slot"
                          checked={slot === s}
                          onChange={() => setSlot(s)}
                          className="accent-gold"
                        />
                        {formatSlot(s)}
                      </label>
                    ))}
                  </fieldset>
                ) : (
                  <p className="text-[14px] leading-relaxed text-muted">
                    Everything is baked fresh for you. This order needs at least {schedule.leadDays} days, so
                    the first open day is {formatDay(schedule.days[0])}.
                  </p>
                )}
              </div>
            </div>
          ) : null}
          {errors.fulfilDate || errors.fulfilSlot ? (
            <p className="mt-3 text-[13px] text-danger">{errors.fulfilDate ?? errors.fulfilSlot}</p>
          ) : null}
        </section>

        <section className="space-y-3">
          <h2 className={h2}>Payment</h2>
          {p.paymentMethods.length ? (
            p.paymentMethods.map((m) => (
              <label
                key={m.method}
                className={cn(card, payment === m.method ? "border-gold bg-mist" : "border-line")}
              >
                <input
                  type="radio"
                  name="paymentMethod"
                  value={m.method}
                  checked={payment === m.method}
                  onChange={() => setPayment(m.method)}
                  className="mt-1 accent-gold"
                />
                <span>
                  {m.label}
                  <span className="block text-[13px] text-muted">{m.detail}</span>
                </span>
              </label>
            ))
          ) : (
            <p className="text-[14px] text-danger">
              Payments are not set up yet. Please contact us to order.
            </p>
          )}
        </section>

        <section className="space-y-4">
          <Check name="billingDiffers" checked={billingDiffers} onChange={setBillingDiffers}>
            {type === "pickup" ? "Add a billing address" : "My billing address is different"}
          </Check>
          {billingDiffers ? (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <TextField
                label="Company (optional)"
                name="billingAddress.company"
                value={billing.company}
                onChange={(e) => setBilling({ ...billing, company: e.target.value })}
                className="sm:col-span-2"
              />
              <TextField
                label="Street address"
                name="billingAddress.line1"
                value={billing.line1}
                onChange={(e) => setBilling({ ...billing, line1: e.target.value })}
                error={errors["billingAddress.line1"]}
                className="sm:col-span-2"
              />
              <AddressRest
                prefix="billingAddress"
                value={billing}
                onChange={setBilling}
                provinces={p.provinces}
                errors={errors}
              />
            </div>
          ) : null}
          <label className="block">
            <span className="mb-1.5 block text-[13px] text-ink-soft">
              Anything else we should know? (optional)
            </span>
            <textarea
              name="note"
              rows={3}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={cn(fieldClass, "h-auto py-3")}
            />
          </label>
          <Check name="acceptTerms" checked={terms} onChange={setTerms}>
            I accept the{" "}
            <Link href="/pages/terms" target="_blank" className="underline">
              terms and conditions
            </Link>{" "}
            and{" "}
            <Link href="/pages/privacy" target="_blank" className="underline">
              privacy policy
            </Link>
            .
          </Check>
          {errors.acceptTerms ? <p className="text-[13px] text-danger">{errors.acceptTerms}</p> : null}
        </section>
      </div>

      <aside className="h-fit space-y-5 bg-mist p-6 lg:sticky lg:top-24">
        {p.summary}
        <dl className="space-y-2 border-t border-line pt-5 text-[14px]">
          <div className="flex justify-between">
            <dt className="text-muted">Subtotal</dt>
            <dd>{formatMoney(p.subtotalCents)}</dd>
          </div>
          {p.discountCents ? (
            <div className="flex justify-between text-success">
              <dt>Discount</dt>
              <dd>-{formatMoney(p.discountCents)}</dd>
            </div>
          ) : null}
          <div className="flex justify-between">
            <dt className="text-muted">{type === "pickup" ? "Collection" : "Delivery"}</dt>
            <dd>{deliveryText}</dd>
          </div>
          <div className="flex justify-between border-t border-line pt-3 text-[17px]">
            <dt>Total</dt>
            <dd>{formatMoney(total)}</dd>
          </div>
          {vat ? (
            <p className="text-right text-[12px] text-muted">Includes VAT of {formatMoney(vat)}</p>
          ) : null}
        </dl>
        {day && slot ? (
          <p className="text-[14px] leading-relaxed">
            {type === "pickup" ? "Collection" : "Delivery"} on {formatDay(day)}, {formatSlot(slot)}
          </p>
        ) : null}
        {trip ? (
          <p className="text-[13px] leading-relaxed text-muted">
            The total does not include the delivery. We will email you a quote for the trip.
          </p>
        ) : null}
        <button
          type="submit"
          disabled={
            pending || !quoteId || !payment || todo.length > 0 || (state.ok && Boolean(state.redirect))
          }
          className={buttonClass("brand", "lg", "w-full")}
        >
          {pending || (state.ok && state.redirect)
            ? "Placing order..."
            : payment === "eft"
              ? "Place order"
              : `Pay ${formatMoney(total)}`}
        </button>
        {todo.length ? (
          <p className="text-center text-[13px] text-muted">Still needed: {todo.join(", ")}</p>
        ) : null}
        <div aria-live="assertive">
          {!state.ok && state.message ? <p className="text-[14px] text-danger">{state.message}</p> : null}
        </div>
      </aside>
    </form>
  );
}
