/**
 * Melinda's Kitchen Checkout: single-page logic
 *
 * Handles: delivery/collection toggle, in-house delivery fee lookup,
 * validation, T&C, coupon apply/remove, payment gateway toggle,
 * order notes, delivery scheduler integration.
 *
 * The delivery fee shown here is display only. The server calculates it
 * and is the only source of the amount charged.
 */
(function ($) {
    'use strict';

    var DTSC = {

        deliveryMethod: 'delivery',
        quoteStatus: 'none', // none, loading, ok, not-serviceable, special-trip, error
        _quoteSeq: 0,        // guards against out-of-order quote responses
        _lastQuoteKey: '',

        // -- VAT display -------------------------------------------------------
        // The business is not VAT registered, so VAT_RATE is 0 and these
        // helpers simply format the delivery fee as charged. Kept so the
        // display code has one place to change if that ever changes.
        VAT_RATE: 0, // business is not VAT registered — no tax on any line
        vatOf: function (exVat) {
            return Math.round((parseFloat(exVat) || 0) * this.VAT_RATE * 100) / 100;
        },
        inclVat: function (exVat) {
            return (Math.round(((parseFloat(exVat) || 0) + this.vatOf(exVat)) * 100) / 100);
        },
        // Build the standard "R172.50 (incl. R22.50 VAT)" shipping markup from
        // an ex-VAT cost, matching the server's order-summary format exactly.
        shippingInclVatHtml: function (exVat) {
            // Not VAT registered: show the delivery rate exactly as charged, no VAT.
            return '<strong>R' + (parseFloat(exVat) || 0).toFixed(2) + '</strong>';
        },

        // -- Optimistic UI state ----------------------------------------------
        // Tracks fire-and-forget AJAX calls so out-of-order responses and
        // rapid user toggles don't corrupt UI state. Each pending action
        // carries an incrementing seq number; when a response arrives with
        // a seq older than the latest, it's discarded (the user has since
        // taken another action and we don't want stale data overwriting
        // the current UI).
        _pendingSeq: 0,
        _latestFulfillmentSeq: 0,

        /**
         * Compute the order total locally from the values already on the
         * page (subtotal + shipping + fees - discount). Used to update the
         * summary optimistically; the server's authoritative figure
         * arrives shortly via refreshOrderSummary() and reconciles any
         * tiny rounding/tax/coupon delta.
         *
         * Reads numeric values out of the existing rendered summary rows
         * — we don't store totals in JS state because WooCommerce/coupon
         * plugins also write to these rows and we want them to remain the
         * source of truth between user actions.
         */
        computeOptimisticTotal: function (newShippingCost) {
            var parseRand = function (selector) {
                var txt = ($(selector).text() || '').replace(/[^\d.,-]/g, '').replace(/,/g, '');
                var n = parseFloat(txt);
                return isNaN(n) ? 0 : n;
            };
            // Subtotal and fees stay constant across a fulfillment toggle.
            var subtotal = parseRand('.dtsc-order-totals .cart-subtotal .amount, .dtsc-order-totals tr.cart-subtotal td');
            var fees     = 0;
            $('.dtsc-order-totals tr.fee td').each(function () {
                fees += parseRand(this);
            });
            // Discount is signed negative in the summary HTML; treat as positive
            // and subtract.
            var discount = 0;
            $('.dtsc-order-totals tr.cart-discount td').each(function () {
                discount += Math.abs(parseRand(this));
            });
            return Math.max(0, subtotal + (parseFloat(newShippingCost) || 0) + fees - discount);
        },

        /**
         * Optimistically write a shipping cost + total into the summary
         * sidebar without waiting for the server. The shipping line and
         * the total update instantly; refreshOrderSummary() runs in the
         * background and reconciles if anything differs (e.g. shipping-
         * dependent tax changes).
         */
        applyOptimisticShipping: function (cost, label) {
            if (label === 'collect' || label === 'collection') {
                $('#dtsc-shipping-label').text('Collection');
                $('#dtsc-shipping-total').html('<strong style="color:#2e7d32;">Free</strong>');
            } else if (cost > 0) {
                $('#dtsc-shipping-label').text('Delivery');
                // Display VAT-inclusive so it matches the server-rendered
                // order summary. #dtsc_shipping_cost stays ex-VAT (set by
                // the caller) — only the displayed figure is gross.
                $('#dtsc-shipping-total').html(this.shippingInclVatHtml(cost));
            } else {
                $('#dtsc-shipping-label').text('Delivery');
                $('#dtsc-shipping-total').text('To be calculated');
            }
            // Optimistic total. Updated again by refreshOrderSummary() when
            // the server response arrives — that one may include
            // shipping-tax adjustments we couldn't compute here. We add the
            // VAT-inclusive shipping so the optimistic total already carries
            // the shipping VAT rather than jumping up on reconcile.
            var optTotal = this.computeOptimisticTotal(cost > 0 ? this.inclVat(cost) : 0);
            // Look for the total in the rendered summary; write into all
            // matching spots so the side panel and the bottom-of-page total
            // stay in sync.
            $('.dtsc-order-totals .order-total .amount, .dtsc-order-totals tr.order-total td .amount').each(function () {
                $(this).text('R' + optTotal.toFixed(2));
            });
        },

        /**
         * Fire a fulfillment-sync AJAX and let the response reconcile
         * authoritative totals. Tracks a seq number so rapid toggles
         * resolve in the right order — only the latest user action's
         * response is allowed to overwrite the UI.
         *
         * Rollback: if the server returns success=false (rare — nonce
         * expired, plugin deactivated mid-session), show a small inline
         * toast and revert deliveryMethod. We don't roll back the
         * shipping number itself because the user's most recent intent
         * is what should win — they've already moved on visually.
         */
        syncFulfillmentOptimistic: function (params) {
            var self = this;
            var mySeq = ++this._pendingSeq;
            this._latestFulfillmentSeq = mySeq;

            $.ajax({
                type: 'POST',
                url: dtscCheckout.ajaxUrl,
                data: $.extend({
                    action: 'dtsc_set_fulfillment',
                    security: dtscCheckout.orderSummaryNonce
                }, params),
                dataType: 'json'
            }).done(function (resp) {
                // Out-of-order guard: if a newer toggle has fired since we
                // started, drop this response on the floor. Otherwise the
                // user's rapid toggle Delivery → Collection → Delivery
                // would briefly show stale Collection totals when the
                // first Collection response lands last.
                if (mySeq !== self._latestFulfillmentSeq) {
                    return;
                }
                if (resp && resp.success === false) {
                    self._toast('Could not save your delivery preference. Please try again.', 'warning');
                    return;
                }
                // Reconcile: pull authoritative totals from server. If they
                // match our optimistic estimate, nothing visible changes;
                // if they differ (e.g. shipping-dependent tax), the user
                // sees the correction land within a few hundred ms.
                self.refreshOrderSummary();
            }).fail(function () {
                if (mySeq !== self._latestFulfillmentSeq) return;
                self._toast('Connection issue saving preference. Your selection is still active.', 'warning');
            });
        },

        /**
         * Non-blocking inline toast for optimistic-UI rollback messages.
         * Auto-dismisses; never a modal — modals belong only on
         * data-integrity failures (payment, irreversible deletes).
         */
        _toast: function (msg, level) {
            var bg = (level === 'warning') ? '#fff3cd' : '#d4edda';
            var fg = (level === 'warning') ? '#856404' : '#155724';
            var $t = $('<div class="dtsc-toast" role="status" aria-live="polite"></div>')
                .text(msg)
                .css({
                    position: 'fixed', right: '20px', bottom: '20px',
                    background: bg, color: fg, padding: '12px 18px',
                    borderRadius: '6px', boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                    zIndex: 99999, fontSize: '14px', maxWidth: '320px',
                    opacity: 0, transition: 'opacity 200ms ease'
                });
            $('body').append($t);
            // Fade in next tick; fade out + remove after 4s.
            setTimeout(function () { $t.css('opacity', 1); }, 10);
            setTimeout(function () {
                $t.css('opacity', 0);
                setTimeout(function () { $t.remove(); }, 250);
            }, 4000);
        },
        // -- end optimistic UI state ------------------------------------------

        /**
         * Apply a successful delivery-fee lookup to the UI.
         * `d` is the server payload from dtsc_get_quote.
         */
        _applyQuoteSuccess: function (d) {
            var $result = $('#dtsc-quote-result');
            var fee     = parseFloat(d.fee) || 0;

            $result.html(this.buildQuoteCard('success',
                '<div class="dtsc-quote-success-row">' +
                    '<span class="dtsc-quote-text">' +
                        '<span class="dtsc-quote-label">Delivery from our kitchen</span>' +
                    '</span>' +
                    '<span class="dtsc-quote-price"><strong>' + this.escapeHtml(d.fee_formatted || ('R' + fee.toFixed(2))) + '</strong></span>' +
                '</div>'
            ));

            if (!$('#dtsc_shipping_cost').length) {
                $('form.dtsc-checkout-form').append('<input type="hidden" id="dtsc_shipping_cost" value="" />');
            }
            $('#dtsc_shipping_cost').val(fee);
            this.quoteStatus = 'ok';

            // Optimistic sidebar update, then reconcile with the server. The
            // server already holds this quote in the session (the lookup
            // stored it), so the sync only needs the fulfilment type.
            this.applyOptimisticShipping(fee, 'delivery');
            this.syncFulfillmentOptimistic({ fulfillment_type: 'delivery' });
        },

        /**
         * Show a failed lookup: out of range, incomplete, or a lookup error.
         * Always offers collection as the way forward.
         */
        _applyQuoteFailure: function (d) {
            var $result = $('#dtsc-quote-result');
            var outOfRange = d && d.code === 'out_of_range';
            var msg = (d && d.message) ? d.message : dtscCheckout.i18n.quoteError;
            var cfg = dtscCheckout.delivery || {};
            var canRequest = outOfRange && d.special_trip && cfg.specialTripEnabled === 'yes';
            this._lastFailure = d;

            $result.html(this.buildQuoteCard(outOfRange ? 'not-serviceable' : 'error',
                '<div class="dtsc-quote-error-msg">' +
                    '<svg class="dtsc-quote-warning-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>' +
                    '<span>' + this.escapeHtml(msg) + '</span>' +
                '</div>' +
                (canRequest ? '<p class="dtsc-quote-options-intro">You can either:</p>' : '') +
                '<div class="dtsc-quote-options' + (canRequest ? '' : ' dtsc-quote-options-single') + '">' +
                    (canRequest
                        ? '<button type="button" class="dtsc-quote-option-btn dtsc-special-trip-btn" id="dtsc-request-special-trip">Request a special trip quote</button>'
                        : '') +
                    '<button type="button" class="dtsc-quote-option-btn dtsc-switch-collect-btn" id="dtsc-switch-to-collect">' +
                        'Switch to Collection' +
                    '</button>' +
                '</div>'
            ));

            var self = this;
            $('#dtsc-request-special-trip').on('click', function () {
                self._enterSpecialTrip(d);
            });

            $('#dtsc_shipping_cost').remove();
            this.quoteStatus = outOfRange ? 'not-serviceable' : 'error';
            this.applyOptimisticShipping(0, 'delivery');
            this.syncFulfillmentOptimistic({ fulfillment_type: 'delivery' });

            $('#dtsc-switch-to-collect').on('click', function () {
                $('.dtsc-delivery-btn[data-method="collect"]').trigger('click');
                var $top = $('.dtsc-delivery-section');
                if ($top.length) {
                    $('html, body').animate({ scrollTop: $top.offset().top - 100 }, 300);
                }
            });
        },

        /**
         * Customer asked for a special trip quote (address outside the
         * radius). Nothing is added to the order total: the bakery approves
         * the trip first and emails a separate payment link for delivery.
         */
        _enterSpecialTrip: function (d) {
            var self = this;
            var st = d.special_trip || {};
            this.quoteStatus = 'special-trip';

            $('#dtsc-quote-result').html(this.buildQuoteCard('special-trip',
                '<div class="dtsc-special-trip-panel">' +
                    '<p class="dtsc-special-trip-heading">Special trip quote requested</p>' +
                    '<div class="dtsc-special-trip-estimate">' +
                        '<span class="dtsc-special-trip-estimate-label">Estimated delivery fee</span>' +
                        '<span class="dtsc-quote-price"><strong>' + this.escapeHtml(st.estimate_formatted || '') + '</strong></span>' +
                    '</div>' +
                    '<p class="dtsc-special-trip-note"><strong>This is not added to your order total.</strong> Pay for your order now and we will confirm whether we can deliver. If we can, we will email you a separate link to pay the delivery fee. If not, your order can be collected from our kitchen.</p>' +
                    '<div class="dtsc-special-trip-field">' +
                        '<label for="dtsc_special_trip_note">Notes for the bakery <span class="dtsc-optional">(optional)</span></label>' +
                        '<textarea id="dtsc_special_trip_note" name="dtsc_special_trip_note" rows="2" placeholder="e.g. gate code, landmarks, preferred time"></textarea>' +
                    '</div>' +
                    '<p class="dtsc-special-trip-cancel"><a href="#" id="dtsc-cancel-special-trip">Cancel request</a> or <a href="#" id="dtsc-st-switch-collect">switch to collection</a></p>' +
                '</div>'
            ));

            $('#dtsc_shipping_cost').remove();
            this._showQuotePending();

            $('#dtsc-cancel-special-trip').on('click', function (e) {
                e.preventDefault();
                self._applyQuoteFailure(self._lastFailure);
            });
            $('#dtsc-st-switch-collect').on('click', function (e) {
                e.preventDefault();
                $('.dtsc-delivery-btn[data-method="collect"]').trigger('click');
            });
        },

        // Sidebar delivery line while a special trip quote is pending.
        _showQuotePending: function () {
            $('#dtsc-shipping-label').text('Delivery');
            $('#dtsc-shipping-total').html('<em>Quote pending</em>');
        },

        init: function () {
            this.bindEvents();
            this.initPaymentToggle();
            this.bindPlaceOrder();

            // Remove WC "No shipping method" notices — our plugin handles shipping.
            (function removeShippingNotices() {
                $('.woocommerce-error li').each(function () {
                    var t = $(this).text().toLowerCase();
                    if (t.indexOf('shipping') !== -1 && (t.indexOf('selected') !== -1 || t.indexOf('available') !== -1)) {
                        var $ul = $(this).closest('ul.woocommerce-error');
                        if ($(this).siblings('li').length === 0) { $ul.remove(); } else { $(this).remove(); }
                    }
                });
            })();
            $(document.body).on('updated_checkout', function () {
                setTimeout(function () {
                    $('.woocommerce-error li').each(function () {
                        var t = $(this).text().toLowerCase();
                        if (t.indexOf('shipping') !== -1 && (t.indexOf('selected') !== -1 || t.indexOf('available') !== -1)) {
                            var $ul = $(this).closest('ul.woocommerce-error');
                            if ($(this).siblings('li').length === 0) { $ul.remove(); } else { $(this).remove(); }
                        }
                    });
                }, 100);
            });
            
            // Clear stale address fields on page load — fresh checkout every time.
            // Only clear shipping/billing address fields, not contact info (name/email/phone).
            var addressFields = [
                '#shipping_address_1', '#shipping_address_2', '#shipping_city',
                '#shipping_state', '#shipping_postcode',
                '#shipping_place_id', '#shipping_latitude', '#shipping_longitude',
                '#billing_address_1', '#billing_address_2', '#billing_city',
                '#billing_state', '#billing_postcode',
                '#billing_place_id', '#billing_latitude', '#billing_longitude'
            ];
            addressFields.forEach(function (sel) {
                var $f = $(sel);
                if ($f.length && $f.attr('type') !== 'hidden') {
                    // Only clear visible fields — hidden country fields should stay as ZA
                    $f.val('');
                }
                // Also clear hidden place/lat/lng fields
                if (sel.indexOf('place_id') !== -1 || sel.indexOf('latitude') !== -1 || sel.indexOf('longitude') !== -1) {
                    $f.val('');
                }
            });

            // Auto-fetch delivery quote on load if address is already filled
            var self = this;
            setTimeout(function () {
                if (self.deliveryMethod === 'delivery') {
                    var city = ($('#shipping_city').val() || '').trim();
                    var postcode = ($('#shipping_postcode').val() || '').trim();
                    if (city && postcode) {
                        self.fetchDeliveryQuote();
                    }
                }
            }, 500);
        },

        /**
         * Bind Place Order using document-level capture.
         * Using document rather than element so gateway button replacements don't break binding.
         */
        bindPlaceOrder: function () {
            var placeOrderBtn = document.getElementById('place_order');
            if (!placeOrderBtn) {
                console.error('[DTSC] #place_order button NOT found');
                return;
            }

            console.log('[DTSC] Binding place order via document capture listener');

            // Capture clicks at document level — fires before any element handler
            document.addEventListener('click', function (e) {
                var target = e.target;
                while (target && target !== document) {
                    if (target.id === 'place_order' || target.name === 'woocommerce_checkout_place_order') {
                        break;
                    }
                    target = target.parentNode;
                }
                if (!target || target === document) return;

                e.preventDefault();
                e.stopPropagation();
                e.stopImmediatePropagation();

                console.log('[DTSC] Place Order clicked (document capture)');

                var btn = document.getElementById('place_order');
                if (btn && (btn.disabled || btn.classList.contains('dtsc-btn-loading'))) {
                    console.log('[DTSC] Button disabled, ignoring click');
                    return false;
                }

                // Sync fields
                DTSC.syncContactToShipping();

                if (DTSC.deliveryMethod === 'delivery' && $('#dtsc_same_as_billing').is(':checked')) {
                    DTSC.copyShippingToBilling();
                }
                if (DTSC.deliveryMethod === 'collect') {
                    // Collection: fill billing with the store address if empty
                    DTSC.copyContactToBilling();
                    DTSC.ensureBillingAddressForCollection();
                }

                // Validate
                if (!DTSC.validateForm()) {
                    console.log('[DTSC] Validation failed');
                    return false;
                }

                console.log('[DTSC] Validation passed, submitting...');
                DTSC.submitCheckout();
                return false;
            }, true);

            // Block native form submit via DOM event
            document.addEventListener('submit', function (e) {
                var form = e.target;
                if (form && (form.classList.contains('checkout') || form.classList.contains('dtsc-checkout-form'))) {
                    e.preventDefault();
                    e.stopImmediatePropagation();
                    console.log('[DTSC] Native form submit blocked (event)');
                    DTSC.submitCheckout();
                    return false;
                }
            }, true);

            // Override the native HTMLFormElement.submit() method on our form.
            // PayFast calls form[0].submit() directly which bypasses ALL event listeners.
            // This is the only way to intercept it.
            var checkoutForm = document.querySelector('form.checkout, form.dtsc-checkout-form');
            if (checkoutForm) {
                var nativeSubmit = checkoutForm.submit.bind(checkoutForm);
                checkoutForm.submit = function() {
                    console.log('[DTSC] Native form.submit() intercepted — running DTSC submit instead');
                    DTSC.submitCheckout();
                };
                console.log('[DTSC] Overrode native form.submit()');
            }
        },

        bindEvents: function () {
            var self = this;

            console.log('[DTSC] bindEvents running, #place_order exists:', $('#place_order').length);

            // Delivery method toggle
            $(document).on('click', '.dtsc-delivery-btn', function (e) {
                e.preventDefault();
                self.toggleDeliveryMethod($(this));
            });

            // Same as billing
            $(document).on('change', '#dtsc_same_as_billing', function () {
                $('#dtsc-billing-fields')[$(this).is(':checked') ? 'slideUp' : 'slideDown'](300);
            });

            // Login toggle
            $(document).on('click', '.dtsc-login-toggle', function (e) {
                e.preventDefault();
                $('.dtsc-login-form').slideToggle(200);
            });

            // Create account toggle — show/hide password field
            $(document).on('change', '#createaccount', function () {
                $('#dtsc-account-password')[$(this).is(':checked') ? 'slideDown' : 'slideUp'](200);
            });

            // Self-receiving toggle — show/hide recipient fields & alt phone
            $(document).on('change', '#dtsc_self_receiving', function () {
                var isSelf = $(this).is(':checked');
                // When self-receiving: hide recipient fields, show alt phone
                // When someone else: show recipient fields, hide alt phone (customer phone is the alt)
                $('#dtsc-recipient-fields')[isSelf ? 'slideUp' : 'slideDown'](300);
                $('#dtsc-alt-phone-row')[isSelf ? 'slideDown' : 'slideUp'](300);
                // Clear fields when hiding
                if (isSelf) {
                    $('#dtsc_recipient_name, #dtsc_recipient_phone').val('');
                } else {
                    $('#dtsc_delivery_phone').val('');
                }
            });

            // Address2 toggle (backup — autocomplete.js also handles this)
            $(document).on('click', '#dtsc-toggle-address2', function (e) {
                e.preventDefault();
                $('.dtsc-address2-wrapper').slideToggle(200);
                $(this).hide();
            });

            // Trigger WC shipping recalculation when delivery address fields change
            var addressTimer = null;
            $(document).on('change', '#shipping_address_1, #shipping_city, #shipping_postcode, #shipping_state, #shipping_country', function () {
                clearTimeout(addressTimer);
                addressTimer = setTimeout(function () {
                    self.updateOrderReview();
                }, 500);
            });
            $(document).on('blur', '#shipping_city, #shipping_postcode', function () {
                clearTimeout(addressTimer);
                addressTimer = setTimeout(function () {
                    self.updateOrderReview();
                }, 300);
            });

            // Order notes
            $(document).on('change', '#dtsc-toggle-notes', function () {
                $('.dtsc-notes-field')[$(this).is(':checked') ? 'slideDown' : 'slideUp'](200);
            });

            // Coupons
            $(document).on('click', '#dtsc-apply-coupon', function (e) {
                e.preventDefault();
                self.applyCoupon();
            });
            $(document).on('keypress', '#dtsc-coupon-code', function (e) {
                if (e.which === 13) { e.preventDefault(); self.applyCoupon(); }
            });
            $(document).on('click', '.dtsc-remove-coupon', function (e) {
                e.preventDefault();
                self.removeCoupon($(this).data('coupon'));
            });

            // Clear validation on input
            $(document).on('input change', '.dtsc-checkout-form input, .dtsc-checkout-form select', function () {
                var $row = $(this).closest('.form-row');
                if ($row.hasClass('woocommerce-invalid') && $(this).val().trim()) {
                    $row.removeClass('woocommerce-invalid woocommerce-invalid-required-field');
                    $row.find('.dtsc-field-error').remove();
                }
            });

            // Terms checkbox — clear error
            $(document).on('change', '#dtsc-terms-checkbox', function () {
                if ($(this).is(':checked')) {
                    $('#dtsc-terms-error').hide();
                    $('#dtsc-terms-wrap').removeClass('dtsc-terms-has-error');
                }
            });
        },

        /* ── Submit Checkout via WooCommerce AJAX ─────── */
        submitCheckout: function () {
            var $form = $('form.checkout, form.dtsc-checkout-form').first();
            var $btn = $('#place_order');
            var originalText = $btn.text() || 'Place Order';

            // Show loading state immediately
            $btn.prop('disabled', true).addClass('dtsc-btn-loading');
            $btn.html('Processing… <span class="dtsc-spinner"></span>');

            // Remove any previous errors
            $('.woocommerce-error, .woocommerce-message, .woocommerce-NoticeGroup, #dtsc-validation-summary').remove();

            // Serialize form data
            var formData = $form.serialize();
            
            // Force required fields into the data string (in case hidden fields aren't serialized)
            formData += '&woocommerce_checkout_place_order=1';

            // Force the delivery/collection choice into the POST data from JS
            // state, so DOM serialisation can never send a stale value. The
            // server re-prices delivery from the submitted shipping address.
            formData = formData.replace(/&?dtsc_delivery_method=[^&]*/g, '');
            formData += '&dtsc_delivery_method=' + encodeURIComponent(DTSC.deliveryMethod);
            formData = formData.replace(/&?dtsc_special_trip=[^&]*/g, '');
            if (DTSC.deliveryMethod === 'delivery' && DTSC.quoteStatus === 'special-trip') {
                formData += '&dtsc_special_trip=yes';
            } else {
                formData = formData.replace(/&?dtsc_special_trip_note=[^&]*/g, '');
            }

            // Always force billing/shipping country for South Africa
            if (formData.indexOf('billing_country=') === -1) {
                formData += '&billing_country=ZA';
            } else {
                formData = formData.replace(/billing_country=[^&]*/g, 'billing_country=ZA');
            }
            if (formData.indexOf('shipping_country=') === -1) {
                formData += '&shipping_country=ZA';
            } else {
                formData = formData.replace(/shipping_country=[^&]*/g, 'shipping_country=ZA');
            }

            // CRITICAL: Force ship_to_different_address=1 so WooCommerce treats the
            // shipping address as an independent record from the billing address.
            // Without this, WC_Checkout copies billing_* into shipping_* at order
            // creation time and the order ends up with the billing address as the
            // delivery destination. This is the front-line guard — there are also
            // server-side enforcements in PHP. Strip any pre-existing value first
            // so the form's hidden input or session can never override us.
            formData = formData.replace(/&?ship_to_different_address=[^&]*/g, '');
            formData += '&ship_to_different_address=1';

            // Post to WooCommerce checkout endpoint
            var checkoutUrl = dtscCheckout.wcAjaxUrl.replace('%%endpoint%%', 'checkout');

            console.log('[DTSC] Submitting checkout to:', checkoutUrl);
            console.log('[DTSC] quoteStatus:', DTSC.quoteStatus, 'deliveryMethod:', DTSC.deliveryMethod);

            $.ajax({
                type: 'POST',
                url: checkoutUrl,
                data: formData,
                dataType: 'text', // Parse manually — plugins can inject scripts before JSON
                timeout: 60000,
                success: function (responseText) {
                    console.log('[DTSC] Raw response length:', responseText.length);
                    
                    // Extract JSON from response — other plugins (e.g. GA) may inject <script> before it
                    var result = null;
                    try {
                        // Try direct parse first
                        result = JSON.parse(responseText);
                    } catch (e) {
                        // Try finding JSON starting from {"result" — handles injected scripts before JSON
                        var searchKeys = ['{"result"', '{ "result"'];
                        for (var k = 0; k < searchKeys.length && !result; k++) {
                            var firstBrace = responseText.indexOf(searchKeys[k]);
                            if (firstBrace !== -1) {
                                var jsonStr = responseText.substring(firstBrace);
                                // Use a balanced-brace parser to extract the full object
                                var depth = 0, endIdx = -1;
                                for (var ci = 0; ci < jsonStr.length; ci++) {
                                    if (jsonStr[ci] === '{') depth++;
                                    else if (jsonStr[ci] === '}') {
                                        depth--;
                                        if (depth === 0) { endIdx = ci; break; }
                                    }
                                }
                                if (endIdx !== -1) {
                                    try {
                                        result = JSON.parse(jsonStr.substring(0, endIdx + 1));
                                    } catch (e2) {
                                        console.error('[DTSC] Could not parse extracted JSON');
                                    }
                                }
                            }
                        }
                    }
                    
                    console.log('[DTSC] Parsed result:', result);

                    if (!result) {
                        // Check if we got redirected to an HTML page (cart empty, order already placed)
                        if (responseText.indexOf('<!DOCTYPE') !== -1 || responseText.indexOf('<html') !== -1) {
                            console.log('[DTSC] Got HTML page — order likely already placed');
                            window.location.href = dtscCheckout.checkoutUrl;
                            return;
                        }
                        DTSC.showCheckoutError($form, $btn, originalText, 'Could not process the response. Please check your orders or try again.');
                        return;
                    }

                    // Handle reload flag (some gateways request this)
                    if (result.reload === true || result.reload === 'true') {
                        window.location.reload();
                        return;
                    }

                    // Handle refresh flag
                    if (result.refresh === true || result.refresh === 'true') {
                        $(document.body).trigger('update_checkout');
                    }

                    if (result.result === 'success' && result.redirect) {
                        console.log('[DTSC] SUCCESS — raw redirect:', result.redirect);
                        
                        // Decode HTML entities and escaped slashes
                        var redirectUrl = result.redirect
                            .replace(/&amp;/g, '&')
                            .replace(/\\u0026/g, '&')
                            .replace(/\\\//g, '/')
                            .replace(/&#038;/g, '&');

                        console.log('[DTSC] Decoded redirect URL:', redirectUrl);
                        console.log('[DTSC] customBase:', dtscCheckout.checkoutUrl);
                        console.log('[DTSC] wcBase:', dtscCheckout.wcCheckoutUrl);

                        // If the redirect is to an external URL (e.g. PayFast payment page),
                        // do NOT rewrite it — just follow it directly.
                        var currentHost = window.location.hostname;
                        try {
                            var redirectHost = new URL(redirectUrl).hostname;
                            if (redirectHost !== currentHost) {
                                console.log('[DTSC] External redirect (e.g. PayFast) — following directly:', redirectUrl);
                                $(document.body).trigger('checkout_place_order_success', [result]);
                                $btn.html('Redirecting… <span class="dtsc-spinner"></span>');
                                window.location.href = redirectUrl;
                                return;
                            }
                        } catch (e) {
                            // Not a valid absolute URL — continue with rewrite logic
                        }

                        // PayFast and other redirect gateways return an order-pay URL.
                        // Our PHP filter (dtsc_fix_order_pay_url) now builds these as
                        // query-string URLs on our shortcode page, but older cached
                        // responses or other gateways may still return pretty-permalink
                        // format. Rewrite /order-pay/ID/ to ?order-pay=ID format on
                        // our shortcode page so the shortcode handler can detect it.
                        var orderPayMatch = redirectUrl.match(/\/order-pay\/(\d+)\/?\??(.*)/);
                        if (orderPayMatch) {
                            var base = (dtscCheckout.checkoutUrl || '').replace(/\/$/, '');
                            var orderId = orderPayMatch[1];
                            var existingParams = orderPayMatch[2] || '';
                            // Build query-string version: ?order-pay=ID&pay_for_order=true&key=xxx
                            var sep = base.indexOf('?') !== -1 ? '&' : '?';
                            // If the existing params already contain key= and pay_for_order=, use them
                            if (existingParams && existingParams.indexOf('key=') !== -1) {
                                redirectUrl = base + sep + 'order-pay=' + orderId + '&' + existingParams;
                            } else {
                                redirectUrl = base + sep + 'order-pay=' + orderId + (existingParams ? '&' + existingParams : '');
                            }
                            console.log('[DTSC] Rewrote order-pay URL to:', redirectUrl);
                        }

                        // Trigger WC events that payment gateways may listen for
                        $(document.body).trigger('checkout_place_order_success', [result]);

                        $btn.html('Redirecting… <span class="dtsc-spinner"></span>');
                        window.location.href = redirectUrl;
                        return;
                    }

                    if (result.result === 'success' && !result.redirect) {
                        window.location.href = dtscCheckout.checkoutUrl;
                        return;
                    }

                    if (result.result === 'failure') {
                        var errorHtml = '';
                        if (result.messages) {
                            var $tmp = $('<div>').html(result.messages);
                            var textErrors = [];
                            $tmp.find('.wc-block-components-notice-banner__content').each(function() {
                                textErrors.push($(this).text().trim());
                            });
                            $tmp.find('.woocommerce-error li, .woocommerce-error').each(function() {
                                var t = $(this).text().trim();
                                if (t && textErrors.indexOf(t) === -1) textErrors.push(t);
                            });
                            if (textErrors.length) {
                                errorHtml = '<ul class="woocommerce-error" role="alert">';
                                for (var i = 0; i < textErrors.length; i++) {
                                    errorHtml += '<li>' + textErrors[i] + '</li>';
                                }
                                errorHtml += '</ul>';
                            } else {
                                errorHtml = result.messages;
                            }
                        } else {
                            errorHtml = '<ul class="woocommerce-error" role="alert"><li>An error occurred. Please try again.</li></ul>';
                        }
                        DTSC.showCheckoutError($form, $btn, originalText, errorHtml, true);
                        return;
                    }

                    DTSC.showCheckoutError($form, $btn, originalText, 'Unexpected response. Please try again.');
                },
                error: function (xhr, status, error) {
                    console.error('[DTSC] AJAX error:', status, error);

                    var msg = 'Something went wrong. Please try again.';
                    if (status === 'timeout') {
                        msg = 'The request timed out. Please check your connection and try again.';
                    } else if (xhr.status === 0) {
                        msg = 'Could not connect to the server. Please check your internet connection.';
                    } else if (xhr.responseText) {
                        // Try to parse error from response
                        try {
                            var resp = JSON.parse(xhr.responseText);
                            if (resp.messages) msg = resp.messages;
                            else if (resp.message) msg = resp.message;
                        } catch (e) {
                            // Response wasn't JSON — might be a PHP error page
                            console.error('[DTSC] Non-JSON response:', xhr.responseText.substring(0, 500));
                        }
                    }
                    DTSC.showCheckoutError($form, $btn, originalText, msg);
                }
            });
        },

        /* ── Show checkout error and reset button ─────── */
        showCheckoutError: function ($form, $btn, originalText, message, isHtml) {
            var html = isHtml ? message : '<ul class="woocommerce-error" role="alert"><li>' + message + '</li></ul>';
            $form.find('.woocommerce-NoticeGroup').remove();
            $form.prepend('<div class="woocommerce-NoticeGroup woocommerce-NoticeGroup-checkout">' + html + '</div>');
            $('html, body').animate({ scrollTop: $form.offset().top - 100 }, 400);

            $btn.prop('disabled', false).removeClass('dtsc-btn-loading');
            $btn.text(originalText);

            $(document.body).trigger('checkout_error', [message]);
        },

        /* ── Delivery fee lookup ───────────────────────── */
        updateOrderReview: function () {
            // Only fetch quote for delivery method
            if (this.deliveryMethod !== 'delivery') return;
            this.fetchDeliveryQuote();
        },

        /**
         * Refresh the order summary sidebar from the server.
         * Called after shipping cost changes (quote received, collection toggle, etc.)
         * so the cart total reflects the actual shipping cost.
         */
        refreshOrderSummary: function () {
            var self = this;
            $.ajax({
                type: 'POST',
                url: dtscCheckout.ajaxUrl,
                data: {
                    action: 'dtsc_get_order_summary',
                    security: dtscCheckout.orderSummaryNonce
                },
                dataType: 'json',
                success: function (resp) {
                    if (resp.success && resp.data && resp.data.html) {
                        var $container = $('.dtsc-order-totals');
                        if ($container.length) {
                            $container.replaceWith(resp.data.html);
                        }
                        // Re-apply shipping label based on current state
                        if (self.deliveryMethod === 'collect' || self.deliveryMethod === 'collection') {
                            $('#dtsc-shipping-label').text('Collection');
                            $('#dtsc-shipping-total').html('<strong style="color:#2e7d32;">Free</strong>');
                        } else if (self.quoteStatus === 'ok' && $('#dtsc_shipping_cost').length) {
                            var cost = parseFloat($('#dtsc_shipping_cost').val());
                            if (cost > 0) {
                                $('#dtsc-shipping-total').html(self.shippingInclVatHtml(cost));
                            }
                        } else if (self.quoteStatus === 'special-trip') {
                            self._showQuotePending();
                        }
                    }
                }
            });
        },

        fetchDeliveryQuote: function () {
            var self = this;
            var address1 = ($('#shipping_address_1').val() || '').trim();
            var city = ($('#shipping_city').val() || '').trim();
            var postcode = ($('#shipping_postcode').val() || '').trim();

            // Need at least street + city + postcode
            if (!address1 || !city || !postcode) return;

            // Autocomplete and the debounced change/blur handlers can all fire
            // for the same address. If this exact address already has a result
            // (or a lookup in flight), keep it: re-running would also wipe a
            // special trip request the customer has just made.
            var key = [address1, city, postcode, ($('#shipping_state').val() || '')].join('|').toLowerCase();
            if (key === this._lastQuoteKey && this.quoteStatus !== 'none') return;
            this._lastQuoteKey = key;

            var mySeq = ++this._quoteSeq;
            var $result = $('#dtsc-quote-result');

            this.quoteStatus = 'loading';
            $('#dtsc-quote-panel').slideDown(200);
            $result.html(this.buildQuoteCard('loading',
                '<div class="dtsc-quote-loading-row">' +
                    '<span class="dtsc-quote-spinner" aria-hidden="true"></span>' +
                    '<span class="dtsc-quote-loading-text">' + this.escapeHtml(dtscCheckout.i18n.gettingQuote) + '</span>' +
                '</div>'
            ));

            $.ajax({
                type: 'POST',
                url: dtscCheckout.ajaxUrl,
                data: {
                    action: 'dtsc_get_quote',
                    nonce: dtscCheckout.quoteNonce,
                    address_1: address1,
                    city: city,
                    state: ($('#shipping_state').val() || '').trim(),
                    postcode: postcode,
                    country: ($('#shipping_country').val() || 'ZA')
                },
                dataType: 'json',
                success: function (resp) {
                    // A newer lookup has started since this one: ignore.
                    if (mySeq !== self._quoteSeq) return;
                    // Customer switched to collection while this was in flight.
                    if (self.deliveryMethod !== 'delivery') return;
                    if (resp && resp.success && resp.data) {
                        self._applyQuoteSuccess(resp.data);
                    } else {
                        self._applyQuoteFailure(resp ? resp.data : null);
                    }
                },
                error: function (xhr) {
                    if (mySeq !== self._quoteSeq) return;
                    if (self.deliveryMethod !== 'delivery') return;
                    var data = null;
                    try { data = JSON.parse(xhr.responseText).data; } catch (e) {}
                    self._applyQuoteFailure(data);
                }
            });
        },

        /* ── Delivery / Collection ──────────────────────── */
        toggleDeliveryMethod: function ($btn) {
            $('.dtsc-delivery-btn').removeClass('dtsc-delivery-btn-active');
            $btn.addClass('dtsc-delivery-btn-active');
            this.deliveryMethod = $btn.data('method');
            $('#dtsc_delivery_method').val(this.deliveryMethod);

            if (this.deliveryMethod === 'delivery') {
                $('#dtsc-shipping-fields').slideDown(300);
                $('#dtsc-collection-fields').slideUp(200);
                $('#dtsc-delivery-schedule-section').slideDown(300);
                $('#dtsc-schedule-title').text('Delivery Date & Time');
                if (window.DTSC_Scheduler && DTSC_Scheduler.renderTimeSlots) { DTSC_Scheduler.renderTimeSlots(); DTSC_Scheduler.updateSelection(); if (DTSC_Scheduler.updateSplitLabel) DTSC_Scheduler.updateSplitLabel(); }
                $('#dtsc-quote-panel').slideDown(200);
                if ($('#dtsc_same_as_billing').is(':checked')) {
                    $('#dtsc-billing-fields').slideUp(200);
                }
                // OPTIMISTIC: update sidebar instantly. If a rate is already
                // cached from an earlier autocomplete resolve, show it; else
                // show the dash and let fetchDeliveryQuote() populate it.
                var cachedCost = ($('#dtsc_shipping_cost').length && this.quoteStatus === 'ok')
                    ? (parseFloat($('#dtsc_shipping_cost').val()) || 0)
                    : 0;
                this.applyOptimisticShipping(cachedCost, 'delivery');
                // Server sync — fire-and-forget. Server-side state will
                // catch up; UI is already correct.
                this.syncFulfillmentOptimistic({ fulfillment_type: 'delivery' });
                // Fetch quote if address is filled. Will overwrite the
                // optimistic shipping number with the real one when ready.
                this.fetchDeliveryQuote();
            } else {
                $('#dtsc-shipping-fields').slideUp(300);
                $('#dtsc-collection-fields').slideDown(200);
                $('#dtsc-billing-fields').slideDown(300);
                $('#dtsc-delivery-schedule-section').slideDown(300);
                $('#dtsc-schedule-title').text('Collection Date & Time');
                if (window.DTSC_Scheduler && DTSC_Scheduler.renderTimeSlots) { DTSC_Scheduler.renderTimeSlots(); DTSC_Scheduler.updateSelection(); if (DTSC_Scheduler.updateSplitLabel) DTSC_Scheduler.updateSplitLabel(); }
                $('#dtsc-quote-panel').slideUp(200);
                // OPTIMISTIC: zero shipping, instant total update.
                this.quoteStatus = 'none';
                this._quoteSeq++; // drop any lookup still in flight
                $('#dtsc_shipping_cost').remove();
                this.applyOptimisticShipping(0, 'collect');
                // Server sync — fire-and-forget with reconciliation.
                this.syncFulfillmentOptimistic({ fulfillment_type: 'collect' });
            }
        },

        /* ── Validation ─────────────────────────────────── */
        validateForm: function () {
            console.log('[DTSC] validateForm called, deliveryMethod:', this.deliveryMethod);
            var valid = true;
            var firstError = null;
            var errorMessages = [];

            $('.dtsc-checkout-form .form-row').removeClass('woocommerce-invalid woocommerce-invalid-required-field');
            $('.dtsc-field-error').remove();
            $('#dtsc-terms-error').hide();
            $('#dtsc-terms-wrap').removeClass('dtsc-terms-has-error');
            $('#dtsc-validation-summary').remove();

            var fields = [
                { id: 'billing_first_name', type: 'text', label: 'First name' },
                { id: 'billing_last_name', type: 'text', label: 'Last name' },
                { id: 'billing_email', type: 'email', label: 'Email address' },
                { id: 'billing_phone', type: 'phone', label: 'Phone number' },
            ];

            if (this.deliveryMethod === 'delivery') {
                fields = fields.concat([
                    { id: 'shipping_address_1', type: 'text', label: 'Delivery street address' },
                    { id: 'shipping_city', type: 'text', label: 'Delivery city' },
                    { id: 'shipping_postcode', type: 'text', label: 'Delivery postal code' },
                ]);
                if (dtscCheckout.requireAddress2 === 'yes') {
                    fields.push({ id: 'shipping_address_2', type: 'text', label: 'Apartment / unit number' });
                }
                if ($('#dtsc_self_receiving').is(':checked')) {
                    // Self-receiving: require alt phone
                    fields.push({ id: 'dtsc_delivery_phone', type: 'phone', label: 'Alternative delivery phone number' });
                } else {
                    // Someone else receiving: require recipient details
                    fields.push({ id: 'dtsc_recipient_name', type: 'text', label: 'Recipient name' });
                    fields.push({ id: 'dtsc_recipient_phone', type: 'phone', label: 'Recipient phone number' });
                }
            } else {
                fields = fields.concat([
                    { id: 'billing_address_1', type: 'text', label: 'Billing street address' },
                    { id: 'billing_city', type: 'text', label: 'Billing city' },
                    { id: 'billing_postcode', type: 'text', label: 'Billing postal code' },
                ]);
            }

            for (var i = 0; i < fields.length; i++) {
                var f = fields[i];
                var $input = $('#' + f.id);
                var $row = $input.closest('.form-row');
                var val = ($input.val() || '').trim();

                if (!val) {
                    $row.addClass('woocommerce-invalid woocommerce-invalid-required-field');
                    $row.append('<span class="dtsc-field-error" role="alert">' + dtscCheckout.i18n.fieldRequired + '</span>');
                    valid = false;
                    errorMessages.push(f.label + ' is required');
                    if (!firstError) firstError = $row;
                    continue;
                }
                if (f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
                    $row.addClass('woocommerce-invalid');
                    $row.append('<span class="dtsc-field-error" role="alert">' + dtscCheckout.i18n.invalidEmail + '</span>');
                    valid = false;
                    errorMessages.push('Please enter a valid email address');
                    if (!firstError) firstError = $row;
                }
                if (f.type === 'phone' && !/^[\d\s\+\-\(\)]{7,20}$/.test(val)) {
                    $row.addClass('woocommerce-invalid');
                    $row.append('<span class="dtsc-field-error" role="alert">' + dtscCheckout.i18n.invalidPhone + '</span>');
                    valid = false;
                    errorMessages.push('Please enter a valid phone number for ' + f.label);
                    if (!firstError) firstError = $row;
                }
            }

            // Scheduler validation: required for delivery and collection
            if (this.deliveryMethod === 'delivery' || this.deliveryMethod === 'collect' || this.deliveryMethod === 'collection') {
                var dateVal = ($('#dtsc_delivery_date').val() || '').trim();
                var timeVal = ($('#dtsc_delivery_time').val() || '').trim();

                // Run scheduler's own validation if available (clears/shows its UI errors)
                if (window.DTSC_Scheduler && typeof DTSC_Scheduler.validate === 'function') {
                    DTSC_Scheduler.validate();
                }

                // Always enforce date + time regardless of scheduler required setting
                if (!dateVal) {
                    valid = false;
                    errorMessages.push('Please select a date');
                    if (!firstError) firstError = $('#dtsc-delivery-schedule-section');
                }
                if (!timeVal) {
                    valid = false;
                    errorMessages.push('Please select a time slot');
                    if (!firstError) firstError = $('#dtsc-delivery-schedule-section');
                }
            }

            // Delivery fee validation
            if (this.deliveryMethod === 'delivery') {
                var maxKm = (dtscCheckout.delivery && dtscCheckout.delivery.maxKm) ? dtscCheckout.delivery.maxKm : '';
                if (this.quoteStatus === 'none' || this.quoteStatus === 'loading') {
                    valid = false;
                    errorMessages.push('Please wait for your delivery fee to be calculated, or enter a complete delivery address');
                    if (!firstError) firstError = $('#dtsc-quote-panel');
                } else if (this.quoteStatus === 'not-serviceable') {
                    valid = false;
                    errorMessages.push('This address is outside our ' + maxKm + ' km delivery area. Please ' +
                        ((dtscCheckout.delivery || {}).specialTripEnabled === 'yes' ? 'request a special trip quote or ' : '') + 'switch to collection.');
                    if (!firstError) firstError = $('#dtsc-quote-panel');
                } else if (this.quoteStatus === 'error') {
                    valid = false;
                    errorMessages.push('We could not calculate a delivery fee for this address. Please check it, or switch to collection.');
                    if (!firstError) firstError = $('#dtsc-quote-panel');
                }
            }

            // Payment method
            if (!$('input[name="payment_method"]:checked').length && $('input[name="payment_method"]').length) {
                valid = false;
                errorMessages.push('Please select a payment method');
                if (!firstError) firstError = $('.dtsc-payment-section');
            }

            // Terms — always required when checkbox exists
            var $tc = $('#dtsc-terms-checkbox');
            if ($tc.length && !$tc.is(':checked')) {
                $('#dtsc-terms-error').text(dtscCheckout.i18n.termsRequired).show();
                $('#dtsc-terms-wrap').addClass('dtsc-terms-has-error');
                valid = false;
                errorMessages.push('Please accept the terms and conditions');
                if (!firstError) firstError = $('#dtsc-terms-wrap');
            }

            // Show summary of errors at the top of the form
            if (!valid && errorMessages.length) {
                var summaryHtml = '<div id="dtsc-validation-summary" class="dtsc-validation-summary" role="alert">';
                summaryHtml += '<strong>Please fix the following to place your order:</strong><ul>';
                for (var j = 0; j < errorMessages.length; j++) {
                    summaryHtml += '<li>' + errorMessages[j] + '</li>';
                }
                summaryHtml += '</ul></div>';
                $('.dtsc-checkout-form').prepend(summaryHtml);
            }

            if (firstError && firstError.length) {
                var scrollTarget = $('#dtsc-validation-summary').length ? $('#dtsc-validation-summary') : firstError;
                $('html, body').animate({ scrollTop: scrollTarget.offset().top - 100 }, 400);
            }
            console.log('[DTSC] validateForm result:', valid, 'errors:', errorMessages);
            return valid;
        },

        /* ── Copy fields ──────────────────────────────────
         *
         * Copies the customer's shipping ADDRESS into the billing ADDRESS
         * fields when "billing same as delivery" is checked. We deliberately
         * do NOT copy first_name / last_name / company / email / phone:
         *
         *   - The billing name is the buyer (from the Contact section).
         *   - The shipping name is the recipient (set by syncContactToShipping
         *     for self-receiving orders, or supplied via dtsc_recipient_*
         *     for gift orders).
         *
         * Copying names in either direction was the original source of the
         * confusion between "buyer" and "recipient". Keep this function
         * strictly an address-only copy.
         * ─────────────────────────────────────────────── */

        /* ── Branded quote-card helpers ──────────────────
         *
         * Three small helpers used by the quote-result renderer below.
         * They live here as DTSC methods so they can be unit-called and
         * so the rendering code stays readable. The visual structure is
         * always the same:
         *   ┌────────────────────────────┐
         *   │ Delivery to: <address>     │  ← header
         *   │ <body content for state>   │  ← varies per state
         *   │ We deliver within 25 km    │  ← footer
         *   └────────────────────────────┘
         * ─────────────────────────────────────────────── */

        // Build a single-line, human-readable address from whatever the
        // customer has typed into the shipping fields so far. Returns ''
        // if no useful address has been entered yet — callers can fall
        // back to a generic label in that case.
        getFormattedShippingAddress: function () {
            var pieces = [
                ($('#shipping_address_1').val() || '').trim(),
                ($('#shipping_address_2').val() || '').trim(),
                ($('#shipping_city').val()      || '').trim(),
                ($('#shipping_state').val()     || '').trim(),
                ($('#shipping_postcode').val()  || '').trim()
            ];
            return pieces.filter(function (p) { return p; }).join(', ');
        },

        // Escape user-supplied strings before injecting them into HTML
        // we build by string concatenation. Small, dependency-free.
        escapeHtml: function (str) {
            if (str === null || str === undefined) return '';
            return String(str)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        },

        // Build the full delivery-fee card HTML. `state` is one of:
        //   'success' | 'loading' | 'not-serviceable' | 'special-trip' | 'error'
        // `bodyHtml` is the state-specific middle content (already escaped
        // / trusted markup that we construct ourselves below).
        buildQuoteCard: function (state, bodyHtml) {
            var address = this.escapeHtml(this.getFormattedShippingAddress()) ||
                          '<span class="dtsc-quote-address-pending">Address not yet entered</span>';

            var header =
                '<div class="dtsc-quote-card-header">' +
                    '<p class="dtsc-quote-header-label">Delivery to</p>' +
                    '<p class="dtsc-quote-header-address">' + address + '</p>' +
                '</div>';

            var footer = '';
            var cfg = dtscCheckout.delivery || {};
            if (cfg.maxKm) {
                footer =
                    '<div class="dtsc-quote-card-footer">' +
                        '<span class="dtsc-quote-rate-note">We deliver within ' + this.escapeHtml(String(cfg.maxKm)) + ' km of our kitchen</span>' +
                    '</div>';
            }

            return '<div class="dtsc-quote-card dtsc-quote-card-' + state + '">' +
                       header +
                       '<div class="dtsc-quote-card-body">' + bodyHtml + '</div>' +
                       footer +
                   '</div>';
        },

        copyShippingToBilling: function () {
            var addressFields = ['address_1', 'address_2', 'city', 'state', 'postcode', 'country'];
            for (var i = 0; i < addressFields.length; i++) {
                var v = $('#shipping_' + addressFields[i]).val();
                if (v) $('#billing_' + addressFields[i]).val(v);
            }
            // Always ensure country is set
            if (!$('#billing_country').val()) {
                $('#billing_country').val('ZA');
            }
            $('#billing_place_id').val($('#shipping_place_id').val());
            $('#billing_latitude').val($('#shipping_latitude').val());
            $('#billing_longitude').val($('#shipping_longitude').val());
        },

        syncContactToShipping: function () {
            // Copy name from contact info to shipping hidden fields
            $('#shipping_first_name').val($('#billing_first_name').val());
            $('#shipping_last_name').val($('#billing_last_name').val());
        },

        copyContactToBilling: function () {
            // For collection, ensure billing country is set
            if (!$('#billing_country').val()) {
                $('#billing_country').val('ZA').trigger('change');
            }
        },

        /* ── Ensure billing address fields are populated for collection orders ── */
        ensureBillingAddressForCollection: function () {
            // If billing address fields are already filled (user entered them), skip
            var addr1 = ($('#billing_address_1').val() || '').trim();
            if (addr1) return;

            // Populate with a placeholder address so WooCommerce can process the order.
            // WC requires billing_address_1, billing_city, billing_postcode, billing_state.
            // Use store/collection address values.
            var $form = $('form.dtsc-checkout-form');

            // Inject/update hidden billing address fields into the form data via hidden inputs
            var storeDefaults = [
                { id: 'billing_address_1', name: 'billing_address_1', val: "Melinda's Kitchen" },
                { id: 'billing_address_2', name: 'billing_address_2', val: 'Faerie Glen' },
                { id: 'billing_city',      name: 'billing_city',      val: 'Pretoria' },
                { id: 'billing_state',     name: 'billing_state',     val: 'GP' },
                { id: 'billing_postcode',  name: 'billing_postcode',  val: '0043' },
                { id: 'billing_country',   name: 'billing_country',   val: 'ZA' },
            ];

            storeDefaults.forEach(function (f) {
                var $el = $('#' + f.id);
                if ($el.length) {
                    // Visible/hidden WC field exists — set its value
                    if (!$el.val()) {
                        $el.val(f.val);
                    }
                } else {
                    // Field doesn't exist in DOM — inject a hidden input
                    var existing = $form.find('input[name="' + f.name + '"][data-dtsc-fallback]');
                    if (existing.length) {
                        existing.val(f.val);
                    } else {
                        $form.append(
                            '<input type="hidden" data-dtsc-fallback="1" name="' + f.name + '" value="' + f.val + '" />'
                        );
                    }
                }
            });
        },

        /* ── Payment Toggle ─────────────────────────────── */
        initPaymentToggle: function () {
            $(document).on('change', 'input[name="payment_method"]', function () {
                var selected = $(this).val();
                $('.payment_box').hide();
                // Show description for selected gateway
                var $box = $('.payment_box.payment_method_' + selected);
                // Only show if it has real content (not staff-only hidden boxes)
                if ($box.length && !$box.hasClass('dtsc-staff-hidden')) {
                    $box.slideDown(200);
                }
                $('.wc_payment_method').removeClass('dtsc-payment-active');
                $(this).closest('.wc_payment_method').addClass('dtsc-payment-active');
            });
            $('input[name="payment_method"]:checked').closest('.wc_payment_method').addClass('dtsc-payment-active');

            // Hide staff-only descriptions with a CSS class (non-destructive)
            this.tagStaffDescriptions();
            $(document.body).on('updated_checkout', $.proxy(this.tagStaffDescriptions, this));
        },

        /**
         * Tag payment descriptions containing "staff use only" with a CSS class.
         * The <li> (radio + label) stays visible; only the description box is hidden.
         */
        tagStaffDescriptions: function () {
            $('.payment_box').each(function () {
                var txt = $(this).text().toLowerCase();
                if (txt.indexOf('staff use only') > -1 || txt.indexOf('for staff') > -1) {
                    $(this).addClass('dtsc-staff-hidden').hide();
                }
            });
        },

        /* ── Coupons ────────────────────────────────────── */
        applyCoupon: function () {
            var code = $('#dtsc-coupon-code').val().trim();
            if (!code) {
                $('#dtsc-coupon-message').html('<span class="dtsc-coupon-error-msg">' + dtscCheckout.i18n.couponEmpty + '</span>').show();
                return;
            }

            var $btn = $('#dtsc-apply-coupon');
            var $msg = $('#dtsc-coupon-message');
            $btn.prop('disabled', true).text('Applying…');
            $msg.hide();

            // WooCommerce coupon handlers use /?wc-ajax=apply_coupon, NOT admin-ajax.php
            var wcAjaxUrl = dtscCheckout.wcAjaxUrl.replace('%%endpoint%%', 'apply_coupon');

            $.ajax({
                url: wcAjaxUrl,
                type: 'POST',
                data: {
                    coupon_code: code,
                    security: dtscCheckout.applyCouponNonce
                },
                success: function (res) {
                    $btn.prop('disabled', false).text('Apply');

                    if (res && typeof res === 'string') {
                        // WC returns HTML notices
                        var isError = res.indexOf('woocommerce-error') !== -1 ||
                                      (res.indexOf('error') !== -1 && res.indexOf('woocommerce-message') === -1);

                        if (isError) {
                            var errorText = res.replace(/<[^>]*>/g, '').trim();
                            $msg.html('<span class="dtsc-coupon-error-msg">' + (errorText || dtscCheckout.i18n.couponError) + '</span>').show();
                        } else {
                            $msg.html('<span class="dtsc-coupon-success">' + dtscCheckout.i18n.couponApplied + '</span>').show();
                            $('#dtsc-coupon-code').val('');
                            self.updateOrderReview();
                            setTimeout(function () { location.reload(); }, 1000);
                        }
                    } else {
                        // Non-string response — could be empty on success in some WC versions
                        $msg.html('<span class="dtsc-coupon-success">' + dtscCheckout.i18n.couponApplied + '</span>').show();
                        $('#dtsc-coupon-code').val('');
                        self.updateOrderReview();
                        setTimeout(function () { location.reload(); }, 1000);
                    }
                },
                error: function () {
                    $btn.prop('disabled', false).text('Apply');
                    $msg.html('<span class="dtsc-coupon-error-msg">' + dtscCheckout.i18n.couponError + '</span>').show();
                }
            });
        },

        removeCoupon: function (code) {
            if (!code) return;

            var wcAjaxUrl = dtscCheckout.wcAjaxUrl.replace('%%endpoint%%', 'remove_coupon');

            $.ajax({
                url: wcAjaxUrl,
                type: 'POST',
                data: {
                    coupon: code,
                    security: dtscCheckout.removeCouponNonce
                },
                success: function () {
                    self.updateOrderReview();
                    setTimeout(function () { location.reload(); }, 500);
                }
            });
        },
    };

    $(function () { DTSC.init(); });
    
    // Expose globally for cross-script communication (address autocomplete, etc.)
    window.DTSC = DTSC;

})(jQuery);
