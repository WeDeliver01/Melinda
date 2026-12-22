/**
 * Customer and staff emails. The store owner edits subject and body in Admin > Notifications; these
 * are the defaults. Bodies are plain text with {{variables}}. Blank lines start paragraphs. Block
 * variables (marked html) insert prepared tables such as the order summary.
 */
export interface TemplateDef {
  key: string;
  name: string;
  audience: "customer" | "staff";
  description: string;
  subject: string;
  body: string;
  variables: string[];
}

const ORDER_VARS = [
  "firstName",
  "orderNumber",
  "orderUrl",
  "storeName",
  "total",
  "orderSummary",
  "deliveryMethod",
  "fulfilment",
  "fulfilmentWhen",
  "tripNote",
  "supportEmail",
];

export const TEMPLATES: TemplateDef[] = [
  {
    key: "order_received_eft",
    name: "Order received, awaiting EFT",
    audience: "customer",
    description: "Sent when a customer chooses EFT. Includes your bank details and the payment reference.",
    subject: "Your order {{orderNumber}}: payment details",
    body: "Hi {{firstName}},\n\nThank you for your order. Please pay {{total}} by EFT using your order number {{orderNumber}} as the reference. We hold your date for {{eftHours}} hours.\n\n{{eftDetails}}\n\n{{orderSummary}}\n\nWe confirm your order as soon as the payment reflects.",
    variables: [...ORDER_VARS, "eftDetails", "eftHours"],
  },
  {
    key: "order_confirmed",
    name: "Order confirmed",
    audience: "customer",
    description:
      "Sent once payment is confirmed. For a collection order, {{fulfilment}} includes your studio address.",
    subject: "Order {{orderNumber}} confirmed",
    body: "Hi {{firstName}},\n\nThank you. Your payment is confirmed and your order is booked in.\n\n{{fulfilment}}\n\n{{tripNote}}\n\n{{orderSummary}}\n\nYou can follow your order here: {{orderUrl}}",
    variables: ORDER_VARS,
  },
  {
    key: "order_ready_for_pickup",
    name: "Ready for collection",
    audience: "customer",
    description: "Sent when you mark a collection order ready.",
    subject: "Order {{orderNumber}} is ready to collect",
    body: "Hi {{firstName}},\n\nYour order is ready. Collect it on {{fulfilmentWhen}} at:\n\n{{pickupAddress}}\n\n{{collectionInstructions}}\n\nPlease bring your order number {{orderNumber}}.",
    variables: [...ORDER_VARS, "pickupAddress", "collectionInstructions"],
  },
  {
    key: "order_shipped",
    name: "Out for delivery",
    audience: "customer",
    description: "Sent when you mark an order out for delivery.",
    subject: "Order {{orderNumber}} is on its way",
    body: "Hi {{firstName}},\n\nYour order has left our kitchen and is on its way to you. Please make sure someone is there to receive it.\n\n{{fulfilment}}",
    variables: ORDER_VARS,
  },
  {
    key: "order_delivered",
    name: "Order delivered or collected",
    audience: "customer",
    description: "Sent when you mark an order delivered or collected.",
    subject: "Order {{orderNumber}} delivered",
    body: "Hi {{firstName}},\n\n{{deliveryNote}}\n\nWe hope every bite is delicious. Thank you for ordering from {{storeName}}.",
    variables: [...ORDER_VARS, "deliveryNote"],
  },
  {
    key: "order_cancelled",
    name: "Order cancelled",
    audience: "customer",
    description: "Sent when an order is cancelled, including unpaid orders that expire.",
    subject: "Order {{orderNumber}} cancelled",
    body: "Hi {{firstName}},\n\nYour order {{orderNumber}} has been cancelled. {{reason}}\n\nIf this is unexpected, reply to this email and we will help.",
    variables: [...ORDER_VARS, "reason"],
  },
  {
    key: "refund_issued",
    name: "Refund issued",
    audience: "customer",
    description: "Sent when a refund is processed.",
    subject: "Refund for order {{orderNumber}}",
    body: "Hi {{firstName}},\n\nWe have refunded {{refundAmount}} for order {{orderNumber}}. {{refundNote}}",
    variables: [...ORDER_VARS, "refundAmount", "refundNote"],
  },
  {
    key: "admin_new_order",
    name: "New order (to you)",
    audience: "staff",
    description: "Sent to the store's support email when an order is paid.",
    subject: "New order {{orderNumber}}: {{total}}",
    body: "{{firstName}} {{lastName}} paid {{total}} by {{paymentMethod}}.\n\n{{deliveryMethod}}\n{{fulfilment}}\n\n{{note}}\n\n{{orderSummary}}\n\nOpen in admin: {{adminUrl}}",
    variables: [...ORDER_VARS, "lastName", "paymentMethod", "note", "adminUrl"],
  },
  {
    key: "trip_quoted",
    name: "Special trip quote",
    audience: "customer",
    description: "Sent with a payment link when you quote the delivery of a special trip.",
    subject: "Delivery quote for order {{parentNumber}}",
    body: "Hi {{firstName}},\n\nWe can deliver order {{parentNumber}} to you. The delivery is {{total}}.\n\n{{message}}\n\nPay for the delivery here: {{orderUrl}}",
    variables: [...ORDER_VARS, "parentNumber", "message"],
  },
  {
    key: "trip_paid",
    name: "Special trip paid",
    audience: "customer",
    description: "Sent once the customer has paid for a special trip.",
    subject: "Your delivery is confirmed",
    body: "Hi {{firstName}},\n\nThank you. Your payment of {{total}} is confirmed and your delivery is booked.\n\n{{orderSummary}}",
    variables: ORDER_VARS,
  },
  {
    key: "trip_declined",
    name: "Special trip not possible",
    audience: "customer",
    description: "Sent when you cannot make a special trip.",
    subject: "About the delivery of order {{orderNumber}}",
    body: "Hi {{firstName}},\n\nWe are sorry, we cannot deliver order {{orderNumber}} to your address.\n\n{{message}}",
    variables: [...ORDER_VARS, "message"],
  },
  {
    key: "customer_sign_in",
    name: "Sign-in link",
    audience: "customer",
    description: "Sent when a customer signs in to their account. This email cannot be switched off.",
    subject: "Your sign-in code is {{signInCode}}",
    body: "Hello,\n\nUse this link to sign in to {{storeName}}: {{signInUrl}}\n\nOr enter this code: {{signInCode}}\n\nBoth work once, for {{minutes}} minutes. If you did not ask to sign in, you can ignore this email.",
    variables: ["signInUrl", "signInCode", "minutes", "storeName"],
  },
  {
    key: "abandoned_cart_1",
    name: "Abandoned cart, first reminder",
    audience: "customer",
    description:
      "First reminder to a customer who started checkout but did not pay. A link to stop reminders is always added if you remove {{optOutUrl}}.",
    subject: "You left something behind",
    body: "Hi {{firstName}},\n\nYour bag is saved. Pick up where you left off: {{cartUrl}}\n\n{{cartSummary}}\n\nNo more reminders about this bag: {{optOutUrl}}",
    variables: ["firstName", "cartUrl", "cartSummary", "optOutUrl", "storeName"],
  },
  {
    key: "abandoned_cart_2",
    name: "Abandoned cart, second reminder",
    audience: "customer",
    description: "Second and last reminder.",
    subject: "Still thinking it over?",
    body: "Hi {{firstName}},\n\nYour bag is still waiting: {{cartUrl}}\n\n{{cartSummary}}\n\nQuestions about flavours, dates or delivery? Just reply.\n\nNo more reminders about this bag: {{optOutUrl}}",
    variables: ["firstName", "cartUrl", "cartSummary", "optOutUrl", "storeName"],
  },
  {
    key: "review_request",
    name: "Review request",
    audience: "customer",
    description: "Sent a set number of days after delivery.",
    subject: "How is your order?",
    body: "Hi {{firstName}},\n\nWe hope you loved your order. Would you share a review? It takes a minute and helps others choose.\n\n{{reviewUrl}}",
    variables: ["firstName", "orderNumber", "reviewUrl", "storeName"],
  },
  {
    key: "quote_received",
    name: "Enquiry received",
    audience: "customer",
    description: "Sent when a customer sends a wedding or bespoke enquiry.",
    subject: "We received your enquiry {{quoteNumber}}",
    body: "Hi {{firstName}},\n\nThank you for your enquiry. We will come back to you within {{responseDays}} working days.\n\nReference: {{quoteNumber}}",
    variables: ["firstName", "quoteNumber", "storeName", "responseDays"],
  },
  {
    key: "quote_sent",
    name: "Quote ready",
    audience: "customer",
    description: "Sent with a payment link when you turn an enquiry into an order.",
    subject: "Your quote {{quoteNumber}} is ready",
    body: "Hi {{firstName}},\n\nYour quote is ready. Review and pay here: {{orderUrl}}\n\n{{fulfilment}}\n\n{{orderSummary}}",
    variables: [...ORDER_VARS, "quoteNumber"],
  },
  {
    key: "admin_quote_request",
    name: "New enquiry (to you)",
    audience: "staff",
    description: "Sent to your support email when an enquiry comes in.",
    subject: "{{occasion}} enquiry {{quoteNumber}} from {{name}}",
    body: "{{name}} sent an enquiry.\n\n{{details}}\n\nOpen in admin: {{adminUrl}}",
    variables: ["quoteNumber", "name", "occasion", "details", "adminUrl"],
  },
  {
    key: "admin_low_stock",
    name: "Low stock (to you)",
    audience: "staff",
    description: "Sent when a tracked item drops to its low-stock level after a sale.",
    subject: "Low stock: {{productTitle}}",
    body: "{{productTitle}} ({{sku}}) has {{available}} left.\n\nRestock in admin: {{adminUrl}}",
    variables: ["productTitle", "sku", "available", "adminUrl"],
  },
  {
    key: "test",
    name: "Test email",
    audience: "staff",
    description: "Sent from the Notifications page to check your email setup.",
    subject: "Test email from {{storeName}}",
    body: "This is a test. If you can read it, emails are working.",
    variables: ["storeName"],
  },
];

export function templateDef(key: string): TemplateDef | undefined {
  return TEMPLATES.find((t) => t.key === key);
}

/** Variables whose values are prepared HTML blocks, inserted without escaping. */
export const HTML_VARS = new Set(["orderSummary", "eftDetails", "cartSummary"]);

export function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

const linkify = (s: string) =>
  s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#7d6246">$1</a>');

export interface Rendered {
  subject: string;
  html: string;
  text: string;
}

/** Fill a template. Unknown variables render as empty strings. */
export function renderTemplate(
  t: { subject: string; body: string },
  vars: Record<string, string>,
  store: { name: string; supportEmail: string },
  textBlocks: Record<string, string> = {},
): Rendered {
  const sub = (s: string, html: boolean) =>
    s.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
      if (HTML_VARS.has(k)) return html ? (vars[k] ?? "") : (textBlocks[k] ?? "");
      const v = vars[k] ?? "";
      return html ? escapeHtml(v) : v;
    });
  const subject = sub(t.subject, false).replace(/\s+/g, " ").trim();
  const text = sub(t.body, false).replace(/\n{3,}/g, "\n\n");
  const paragraphs = t.body
    .split(/\n{2,}/)
    .map((p) => {
      const filled = sub(p, true);
      // A paragraph whose variables are all empty (no note, no trip) leaves no gap.
      if (!filled.trim()) return "";
      const isBlock = /^\s*\{\{\s*(\w+)\s*\}\}\s*$/.test(p) && HTML_VARS.has(p.trim().slice(2, -2).trim());
      return isBlock
        ? filled
        : `<p style="margin:0 0 16px;line-height:1.6">${linkify(filled).replace(/\n/g, "<br>")}</p>`;
    })
    .join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#f8f9f4;font-family:Montserrat,'Segoe UI',Arial,sans-serif;color:#636363">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8f9f4;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;padding:40px 32px">
<tr><td style="font-size:13px;font-weight:500;letter-spacing:0.2em;text-transform:uppercase;padding-bottom:8px">${escapeHtml(store.name)}</td></tr>
<tr><td style="padding-bottom:28px"><div style="height:1px;width:48px;background:#b69778"></div></td></tr>
<tr><td style="font-size:15px">${paragraphs}</td></tr>
</table>
<p style="font-size:12px;color:#6e6e73;margin-top:20px">${escapeHtml(store.name)}${store.supportEmail ? ` · ${escapeHtml(store.supportEmail)}` : ""}</p>
</td></tr></table></body></html>`;
  return { subject, html, text };
}
