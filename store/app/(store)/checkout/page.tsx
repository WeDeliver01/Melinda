import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import type { Address } from "@/db/schema/commerce";
import { readCartId } from "@/server/cart/cookie";
import { loadCart } from "@/server/cart/service";
import { listAddresses } from "@/server/customers/service";
import { getCustomer } from "@/server/customers/session";
import { scheduleFor } from "@/server/fulfilment/schedule";
import { availablePaymentMethods, PAYMENT_LABELS } from "@/server/payments/methods";
import { PROVINCES } from "@/server/settings/registry";
import { getSetting } from "@/server/settings/service";
import { CheckoutForm } from "@/store/checkout-form";
import { LineDetails } from "@/store/line-summary";
import { Track } from "@/store/track";
import { formatMoney } from "@/ui/format";
import { mediaSrc } from "@/ui/media";

export const metadata: Metadata = { title: "Checkout", robots: { index: false } };

const PAYMENT_DETAIL: Record<string, string> = {
  yoco: "Visa, Mastercard, Apple Pay and Google Pay, through Yoco.",
  bobpay: "Instant EFT, card, Capitec Pay, SnapScan and more, through BobPay.",
  eft: "Pay into our bank account. We hold your date while you pay.",
};

function addressFields(a: Address): Record<string, string> {
  return {
    line1: a.line1,
    line2: a.line2 ?? "",
    suburb: a.suburb ?? "",
    city: a.city,
    province: a.province,
    postalCode: a.postalCode,
    company: a.company ?? "",
  };
}

export default async function CheckoutPage() {
  const id = await readCartId();
  const db = getDb();
  const cart = id ? await loadCart(db, id) : null;
  if (!cart || cart.lines.length === 0 || cart.hasProblems) redirect("/cart");
  const [methods, delivery, collection, studio, vat, window] = await Promise.all([
    availablePaymentMethods(db),
    getSetting(db, "fulfilment.delivery"),
    getSetting(db, "fulfilment.collection"),
    getSetting(db, "fulfilment.studio"),
    getSetting(db, "tax.vat"),
    getSetting(db, "orders.payment_window"),
  ]);
  const canCollect = collection.enabled && !cart.lines.some((l) => l.deliveryOnly);
  const [deliverySchedule, collectionSchedule] = await Promise.all([
    delivery.enabled ? scheduleFor(db, "delivery", cart.lines) : null,
    canCollect ? scheduleFor(db, "pickup", cart.lines) : null,
  ]);
  const customer = await getCustomer();
  const saved = customer ? await listAddresses(db, customer.id) : [];
  const def = saved[0]?.address;
  const summary = (
    <ul className="space-y-4">
      {cart.lines.map((l) => (
        <li key={l.id} className="flex gap-3">
          <div className="h-16 w-14 shrink-0 overflow-hidden bg-paper">
            {l.image ? (
              // biome-ignore lint/performance/noImgElement: thumbnail
              <img src={mediaSrc(l.image, 320)} alt="" className="h-full w-full object-cover" />
            ) : null}
          </div>
          <div className="min-w-0 flex-1 text-[14px]">
            <p>
              {l.quantity} × {l.productTitle}
            </p>
            <LineDetails variantTitle={l.variantTitle} selections={l.selections} />
          </div>
          <p className="text-[14px]">{formatMoney(l.lineTotalCents)}</p>
        </li>
      ))}
    </ul>
  );
  return (
    <div className="store-wrap pt-12 pb-8">
      <Track type="checkout_start" />
      <h1 className="heading-page mb-10 text-center">Checkout</h1>
      <CheckoutForm
        provinces={PROVINCES}
        paymentMethods={methods.map((m) => ({
          method: m,
          label: PAYMENT_LABELS[m],
          detail:
            m === "eft"
              ? `${PAYMENT_DETAIL.eft} Orders not paid within ${window.eftHours} hours are cancelled.`
              : PAYMENT_DETAIL[m]!,
        }))}
        delivery={deliverySchedule}
        collection={collectionSchedule && { ...collectionSchedule, area: studio.area }}
        subtotalCents={cart.totals.subtotalCents}
        discountCents={cart.totals.discountCents}
        vatRatePercent={vat.enabled ? vat.ratePercent : null}
        signedInEmail={customer?.email}
        savedAddresses={saved.map((a) => ({ id: a.id, address: a.address }))}
        initial={{
          email: customer?.email ?? cart.email,
          firstName: customer?.firstName || def?.firstName || cart.firstName,
          lastName: customer?.lastName || def?.lastName || "",
          phone: customer?.phone || def?.phone || cart.phone,
          whatsappOptIn: customer?.whatsappOptIn ?? cart.whatsappOptIn,
          address: def ? addressFields(def) : null,
        }}
        summary={summary}
      />
    </div>
  );
}
