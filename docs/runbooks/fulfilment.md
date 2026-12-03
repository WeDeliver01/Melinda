# Runbook: collection and delivery

Covers roadmap step 1.4. Rules come from Melinda's own published copy and her checkout plugin, not assumptions:

| Rule | Source |
|---|---|
| 5 days lead time | Shop page: "We require 5 days lead time" |
| Tuesday to Saturday, closed Mondays, Sundays and public holidays | Shop page |
| Time slots per day (below) | Melinda's Kitchen Checkout plugin, `slots_by_day()` |
| Online orders up to 90 days ahead | Checkout plugin. The 9-month limit in the FAQ applies to wedding cake enquiries. |
| Collection from the studio in Faerie Glen; street address only in the confirmation email | Checkout plugin, confirmed by Operandi |
| Wedding cakes are always delivered | FAQ: "All wedding cakes are delivered by Melinda's Kitchen" |
| Delivery priced per km from the studio, R30/km within 25 km; special trip quotes beyond | Checkout plugin settings |

| Day | Delivery | Collection |
|---|---|---|
| Tuesday | 12:00 to 16:00 | 12:00 to 16:00 |
| Wednesday to Friday | 09:00 to 11:00, 14:00 to 16:00 | same |
| Saturday | 09:00 to 10:00, 10:00 to 12:00 | 09:00 to 10:00 |

## How it is split

**Melinda's Kitchen Checkout** (`wordpress/plugins/melindas-kitchen-checkout/`, Operandi's own plugin from Commit 1) owns the checkout for the PHP launch: the single-page form, the delivery or collection toggle, Google address autocomplete, the per-km delivery fee, special trip requests, the date and time picker, and the order meta, emails and packing slips. It is a classic shortcode checkout (`[melindas_kitchen_checkout]`) and declares itself incompatible with the Checkout block.

**`mk-core` 1.2** holds the rules, so they survive a checkout or theme change:

- `Fulfilment_Rules`: pure PHP date logic. Lead time, open weekdays, SA public holidays (including Easter and Sunday-to-Monday moves), closed dates, and time slot matching. Unit tested: `php wordpress/plugins/mk-core/tests/test-fulfilment-rules.php`.
- With the checkout plugin active, mk-core:
  - sets the picker's lead time from its *Lead time* setting (`dtsc_lead_time_days`),
  - adds SA public holidays and its closed dates to the picker (`dtsc_blocked_dates`), so they no longer need entering by hand,
  - checks the submitted date and time slot on the server when the order is placed. The picker only runs in the browser, so before this a stale tab or a script could book a Monday, a holiday or tomorrow.
  - refuses collection when a **delivery-only** product (wedding cakes) is in the cart.
- Without the checkout plugin (the headless build), mk-core registers its own date field through the Additional Checkout Fields API and hides WooCommerce Local Pickup for delivery-only products. That mode is dormant until roadmap Phase 3.
- **Settings Melinda edits herself:** WooCommerce > Settings > Shipping > Collection & delivery (lead time, closed dates), and WooCommerce > Melinda's Kitchen Checkout (delivery rates, collection address, closures). The **Delivery only** checkbox is on each product under Product data > Shipping.

**Delicate Courier Platform** is not used. The checkout plugin replaced it in 1.1.0 with in-house delivery, and strips any shipping rates it adds. Deactivate it on any site where it is still installed. It is not in this repo.

## Setup on staging

```bash
bash scripts/deploy.sh staging                        # from the repo, on the tailnet
ssh root@100.66.152.34
su - melindaskitchen-staging
cd htdocs/staging.melindaskitchen.co.za
wp plugin deactivate delicate-courier-platform        # if present
wp eval-file ~/melinda-ops/scripts/setup-fulfilment.php
wp eval-file ~/melinda-ops/scripts/setup-fulfilment.php apply address="<studio street address>"
```

Then in WooCommerce > Melinda's Kitchen Checkout: set the exact store address or coordinates (delivery distances are wrong from a suburb), confirm the Google key with *Test delivery pricing*, and check the Checkout page contains `[melindas_kitchen_checkout]`.

## Checkout test (staging)

| Test | Expected |
|---|---|
| Cupcakes, collection | Picker starts 5 days out; no Sun, Mon or public holidays; Saturday offers 09:00 to 10:00 only |
| Cupcakes, delivery, Pretoria address | Delivery fee shown; Saturday offers both slots |
| Address over 25 km | Special trip request offered, no fee added |
| Simplistic Wedding Cake, collection | Order refused: "is delivered by us and cannot be collected" |
| Collection order email | Contains the collection street address and a directions link; checkout page shows only Faerie Glen, Pretoria |
| Order in admin | Date, time, method and fee under the shipping address |
| Payment | BobPay completes and the order moves to Processing |

## Defaults applied without Melinda's answers

These were open questions. Defaults were chosen so the build is not blocked; each is a setting she can change.

| Question | Default |
|---|---|
| Is the Macaron Tower delivery only? | No. Only cakes for the wedding itself are flagged; sample boxes and the tower stay collectable. |
| Where is the studio street address shown? | Only in the confirmation email (Operandi). |
| Collection time slots | As coded in the checkout plugin (table above). |

## Still open

- The shop page says 5 days lead time; most product descriptions say "at least 6 days" and Themed Cakesicles say 4. The checkout enforces 5 for everything. Which is right is a business decision, so the copy was not changed.
- Delivery-only products: the checkout plugin still shows the collection option and the order is refused on submit. Hiding the toggle when such a product is in the cart is a small follow-up in the plugin's JS.
- The headless build (Phase 3) needs the checkout plugin's delivery pricing and slots exposed through the Store API. Plan that when Phase 3 starts.
