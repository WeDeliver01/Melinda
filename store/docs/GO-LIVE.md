# Before opening

Work down the list. The first screen of the admin also shows what is still missing.

## In the admin

- [ ] **Your account**: two-step sign-in on.
- [ ] **Settings > EFT bank details**: entered. EFT appears at checkout only then.
- [ ] **Business rules > Studio address**: the full street address. It is sent only to customers
      whose collection order is paid.
- [ ] **Integrations > BobPay** (and Yoco if used): keys saved, live, switched on.
- [ ] **Integrations > Google Maps**: a key with the Routes API and Places API (New) on. Without
      it every delivery becomes a special trip that you price by hand.
- [ ] **Integrations > Resend** or **SMTP**: saved, then send a test from **Notifications**.
      Without it customers get no emails and cannot sign in to their accounts.
- [ ] **Calendar**: holidays and leave blocked.
- [ ] **Products**: prices checked. Christmas, Valentine's and Mother's Day products are drafts.
- [ ] **Design > Pages**: terms, privacy and delivery read and agreed.

## Test orders, small amounts, your own email

- [ ] BobPay: pay, the order turns paid, the confirmation arrives. Refund it.
- [ ] EFT: bank details arrive; confirm the payment on the order.
- [ ] Delivery to an address inside 25 km: the fee is right.
- [ ] An address outside 25 km: pay, quote the trip, pay the trip.
- [ ] Collection: the street address is in the confirmation; mark ready, mark collected.

## Server

- [ ] Backups run nightly and are copied off the server (docs/RUNBOOK.md).
- [ ] A copy of `.env` is kept somewhere safe off the server.
- [ ] After moving to the real domain: `SITE_INDEXING=on`.
