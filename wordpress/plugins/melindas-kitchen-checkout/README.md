# Melinda's Kitchen Checkout

A single-page WooCommerce checkout for **Melinda's Kitchen** (melindaskitchen.co.za).

It gives the customer, on one page:

- **A Delivery / Collection toggle.**
- **Delivery address** fields with Google address autocomplete, and a **delivery fee** worked out from the distance to the store (shown only for delivery).
- **Special trip quote requests** for addresses outside the delivery radius, approved by the bakery before any delivery fee is charged.
- **Collection details** for Melinda's Kitchen (shown only for collection).
- **A date & time slot picker**, driven by the product appointment date in the cart.
- Payment (BobPay), order notes, terms, and Place Order.

> **Design note:** the checkout inherits Melinda's site colours and fonts from the Total theme's CSS variables (`--wpex-accent`, `--wpex-body-font-family`, etc.). See *Brand colour* below to force a specific hex.

---

## 1. Install / update

1. Upload `melindas-kitchen-checkout.zip` in **Plugins → Add New → Upload Plugin** (choose *Replace current with uploaded* when updating), or drop the `melindas-kitchen-checkout` folder into `/wp-content/plugins/`.
2. **Activate** it.
3. Updating from 1.0.x: the first admin page load after the update adds the new delivery settings (R30/km, 25 km) and removes the old courier and special-trip settings. The **Delicate Courier Platform** plugin is no longer used by this checkout and should be deactivated: it adds its own shipping rates, which this checkout strips.

In this repo the plugin is deployed by `scripts/deploy.sh` with the theme and mk-core. Do not upload a zip over it on the server: the next deploy replaces it.

## 2. Point the Checkout page at this plugin

WooCommerce 8+ defaults to the block checkout. This plugin uses a shortcode.

1. **Pages → Checkout → Edit.**
2. Replace the content with a **Shortcode** block containing:

       [melindas_kitchen_checkout]

   (The old `[delicate_two_step_checkout]` shortcode also still works, as an alias.)
3. **Update** the page.
4. **WooCommerce → Settings → Advanced → Page setup**: confirm **Checkout page** is this page.
5. If the block checkout still renders, add to the theme's `functions.php`:

       add_filter( 'woocommerce_use_block_checkout', '__return_false' );

## 3. Settings

Go to **WooCommerce → Melinda's Kitchen Checkout**.

### Google API key

One Google Maps Platform key is used for both address autocomplete and delivery distance. In Google Cloud Console, the key's project needs:

- **Maps JavaScript API** and **Places API** (address autocomplete, already in use)
- **Routes API** (delivery distance). If the project already has the older **Distance Matrix API** enabled, that is used automatically when Routes API isn't available.

If the key is restricted to the website (HTTP referrers), server-side distance lookups still work because the plugin sends the site address as the referrer. If Google rejects them anyway, create a second key restricted by **IP address** (the server's IP) with only Routes API enabled, and enter it as **Server API key**.

### In-house Delivery

| Setting | Default | What it does |
|---|---|---|
| Store address (delivery origin) | Faerie Glen, Pretoria | Where distances are measured from. **Enter the exact street address.** |
| Store coordinates (optional) | blank | `latitude, longitude` of the store. Most precise; used instead of the address when set. |
| Rate per km (R) | 30 | Charged per km of road distance, one way. |
| Maximum delivery radius (km) | 25 | Further than this: no delivery, the customer is asked to choose collection. |
| Radius measured as | Road distance | Or *Straight line from the store* (a true radius on the map). The fee is always road km x rate. |
| Minimum delivery fee (R) | 0 | Optional floor for very short trips. 0 = none. |
| Server API key (optional) | blank | Only if the main key blocks server requests (see above). |

**How the fee is calculated:** road distance rounded to 0.1 km, times the rate, rounded to the nearest rand. For example, 12.4 km x R30 = R372.

**What customers see:** the delivery fee only, plus the delivery radius ("We deliver within 25 km of our kitchen"). The rate per km, the distance and the drive time are internal: they are never shown or sent to the browser, and appear only in the admin order screen, the test tool and packing slips.

The fee is always calculated on the server and recalculated from the order's delivery address when the order is placed, so the amount charged can't be changed from the browser. Distances are cached per address for 7 days to keep Google API usage low.

**Test delivery pricing:** at the bottom of the settings page, enter any address to see its distance, whether it's inside the radius, the fee, and which Google API answered. Use this to confirm the key works after setting up Routes API.

### Special Trips (outside the delivery radius)

| Setting | Default | What it does |
|---|---|---|
| Allow special trip requests | On | Offer "Request a special trip quote" when an address is outside the radius. Off = collection only. |
| Estimate rate per km (R) | 30 | Only for the estimate the customer sees. You set the real fee when approving. |

How it works:

1. **Customer:** an address outside the radius shows *Request a special trip quote* and *Switch to Collection*. Requesting shows an estimate (road km x estimate rate) with a clear note that it is **not added to the order total**. The customer can add notes (gate code etc.) and pays for the products only.
2. **Bakery:** the order is marked **Special trip: approve** in the orders list (*Fulfilment* column), listed in a notice on the Dashboard, flagged in the new-order admin email, and has a **Special trip request** box on the order screen showing the address, distance, estimate and customer note.
3. **Approve:** enter the fee to charge and click *Approve & email payment link*. A separate order containing only that delivery fee is created and the customer is emailed a link to pay it (they choose the payment method on the pay page). When it's paid, the original order is marked **Special trip: paid** and a note is added. The box shows the payment link and a *Resend payment link* button until then.
4. **Decline:** edit the message if needed and click *Decline & email customer*. The customer gets it as an order note email; the original order stays as is for collection.

Registered customers may be asked to log in before paying the delivery-fee order (standard WooCommerce behaviour for orders linked to an account). Guest orders open the pay page directly.

### Collection

| Setting | Default | What it does |
|---|---|---|
| Collection address (email only) | blank | Street address and directions. Sent in the order confirmation email for collection orders, with a Google Maps directions link. The checkout itself only shows "Faerie Glen, Pretoria". |

### Delivery & Collection Closures

Block specific dates (closures, fully-booked days) for both delivery and collection. South African public holidays are added automatically by the **mk-core** plugin, so they do not need to be entered here.

### Trading days and time slots

These are fixed in code (`get_scheduler_config()` in `includes/class-frontend-checkout.php`), not in settings:

| Day | Delivery | Collection |
|---|---|---|
| Tuesday | 12:00 to 16:00 | 12:00 to 16:00 |
| Wednesday to Friday | 09:00 to 11:00, 14:00 to 16:00 | same |
| Saturday | 09:00 to 10:00, 10:00 to 12:00 | 09:00 to 10:00 |
| Sunday, Monday | closed | closed |

The earliest date is 5 days from today (`dtsc_lead_time_days` filter, set by mk-core from its *Lead time* setting) and the latest is 90 days ahead.

### Server-side checks (mk-core)

The date picker runs in the browser. When **mk-core** is active it also checks the submitted date on the server and refuses the order if the date is inside the lead time, on a closed day, a public holiday or a blocked date, or if the cart holds a delivery-only product (wedding cakes) and the customer chose collection.

## 4. Order details

Delivery orders store the distance, rate and fee on the order (shown in the order screen under the shipping address) and include the distance on packing slips. The charge appears as a **Delivery** fee line on the order.

The orders list has a **Fulfilment** column: Collection, Delivery (with km), or the special trip status. Special trip status also shows on the customer's order page, order emails and packing slips.

## 5. Brand colour

The checkout uses the live theme's accent automatically. To force a colour, open `assets/css/checkout.css` and near the top either change the fallback:

       --mkc-brand: #1E4D3B;   /* fallback only */

or uncomment and set:

       --wpex-accent-override: #1E4D3B;   /* forces this colour over the theme */

---

## Before going live

- [ ] **Exact store address** (or coordinates) set under In-house Delivery. Distances are wrong if this is only a suburb.
- [ ] **Collection address** set under Collection, so collection customers get it in their confirmation email.
- [ ] **Delicate Courier Platform** deactivated.
- [ ] **Routes API** enabled for the Google key; the *Test delivery pricing* tool returns a distance.
- [ ] Collection-order billing fallback in `assets/js/two-step-checkout.js` (`ensureBillingAddressForCollection` → `storeDefaults`) matches the store address.
- [ ] Place a test order for **delivery** (check the fee) and for **collection** (no fee).
- [ ] Place a test **special trip** request with an address over 25 km away, approve it, and pay the emailed link.

## License

GPL-2.0+
