# How the store works

One Next.js app serves the shop and the admin. A second container runs background jobs from a
queue in the same Postgres database. Nothing else is needed: no WordPress, no hosted database, no
outside sign-in service.

It began as a copy of the Born Again Collective store and was reworked for a bakery: dates and
times, delivery by distance, shared option lists, and enquiries for wedding cakes.

## Catalogue

- **Products** have sizes (up to three size-like options), each combination a variant with its own
  price. Stock counting is off unless switched on per variant: a bakery bakes to order.
- **Option sets** ("Flavours and options") hold everything else a customer chooses: flavours,
  colours, toppers, wording, photos. A set is shared: adding a flavour once offers it on every
  product that uses the set. Types: choose one, choose several, short text, long text, photos.
- A choice can add a **once** amount (a topper), an amount for **each** item, or a **percent** of
  the size's price (a premium flavour).
- A product can ask for a **minimum quantity**, its own **notice** in days, and **delivery only**.
- **Collections** are picked by hand or filled by tag.

## Dates

`src/server/fulfilment/calendar.ts` and `schedule.ts`. A day can be chosen when it:

1. is at least the notice of the slowest item in the bag away (default 5 days);
2. is not further ahead than the booking window (default 270 days);
3. has times on that weekday (separate lists for delivery and collection);
4. is not a South African public holiday, a blocked day, or full.

All of it is edited in **Admin > Business rules** and **Admin > Calendar**. The day and time are
checked again, with a lock on the day, when the order is placed.

## Delivery

| Method       | When                                                           | Price                                              |
| ------------ | -------------------------------------------------------------- | -------------------------------------------------- |
| Delivery     | The road distance from the studio is within the radius (25 km) | Distance one way x rate (R30 per km), nearest rand |
| Special trip | Further away, or the distance could not be worked out          | Order paid now, trip quoted after                  |
| Collection   | Always, unless the bag has a delivery-only product             | Free                                               |

Google Maps is called only from the server. A distance is remembered for 7 days. The customer sees
the fee and the radius, never the distance or the rate.

A **trip quote** creates a small second order linked to the first, with its own payment link. When
it is paid the main order shows the trip as paid. If the payment lapses it can be quoted again.

## Orders and payment

`pending_payment` or `awaiting_eft` > `processing` ("To bake") > `ready_for_pickup` or `shipped`
("Out for delivery") > `collected` or `delivered`. Unpaid orders expire and release their stock and
coupon.

BobPay, Yoco and EFT. Card details are typed only on the gateway's own page. A gateway's
notification is stored first, its signature checked, then the amount compared with the order.
Prices are always worked out by `src/server/cart/pricing.ts` and `catalog/selections.ts`; the
browser's numbers are never trusted.

Enquiries (`/enquiry`) are answered with a quote, which becomes an order the customer pays by link.

## Sign-in

- **Admin:** email and password (scrypt), plus an authenticator code once set up. Changing bank
  details, keys or erasing a customer asks for the password again.
- **Customers:** a link and 6 digit code by email. Orders placed as a guest with the same email
  appear once they sign in. A customer session never opens the admin.
- Sessions, codes and links are stored only as hashes.

## Content

Pages are built from sections in **Admin > Design**, with drafts, versions and restore. The first
import fills them with the original site's words. `src/content/redirects.ts` sends the old
WordPress addresses to the new ones.

## Settings and keys

Settings live in `src/server/settings/registry.ts`: each has a schema, a default and an admin form,
and every change is versioned. Integration keys are encrypted with `APP_ENCRYPTION_KEY`.

Settings, products and pages are kept in memory; database triggers announce each change, so every
container drops its copy at once.

## Privacy (POPIA)

A customer's data can be downloaded and erased, by them or in the admin. Erasing keeps order
numbers, items and amounts for the accounts, without a name, contact details or address.

## Known limits

- One staff role: everyone in the admin can do everything.
- No VAT invoices. VAT can be switched on as a line when the business registers.
- BobPay and EFT refunds are sent by hand, then recorded.
- There is no weekly cut-off ("orders close Wednesday 16h00"): the notice in days does that work.
