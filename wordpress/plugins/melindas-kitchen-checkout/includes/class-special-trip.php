<?php
/**
 * Special trip delivery requests (addresses outside the delivery radius).
 *
 * Flow:
 *   1. The address is outside the radius. Instead of only offering collection,
 *      the checkout offers "Request a special trip quote" with an estimated fee
 *      (distance x special trip rate). Nothing is added to the cart: the
 *      customer pays for the products only.
 *   2. The order is saved with _dtsc_special_trip = 'requested' and the bakery
 *      sees a "Special trip request" box on the order screen.
 *   3. Approve: the bakery confirms (or edits) the fee. A separate pending
 *      order holding just that delivery fee is created and the customer is
 *      emailed its payment link. Status becomes 'approved', then 'paid' once
 *      that delivery order is paid.
 *      Decline: the customer is emailed a note (editable) and the status
 *      becomes 'declined'. The original order stays as is.
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

class DTSC_Special_Trip {

    const META_STATUS   = '_dtsc_special_trip';             // requested | approved | declined | paid
    const META_DISTANCE = '_dtsc_special_trip_distance_km';
    const META_ESTIMATE = '_dtsc_special_trip_estimate';
    const META_RATE     = '_dtsc_special_trip_rate_per_km';
    const META_NOTE     = '_dtsc_special_trip_note';
    const META_FEE      = '_dtsc_special_trip_fee';          // approved fee
    const META_PAY_ID   = '_dtsc_special_trip_payment_order';
    const META_PARENT   = '_dtsc_special_trip_parent_order'; // on the delivery-fee order
    const CREATED_VIA   = 'dtsc_special_trip';

    public function __construct() {
        // Save the request on the order. Priority 9: before DTSC_Order_Meta
        // (priority 10) clears the delivery quote from the session.
        add_action( 'woocommerce_checkout_create_order', array( $this, 'save_request' ), 9, 2 );

        // Admin: action box on the order screen, AJAX actions, pending notice.
        add_action( 'add_meta_boxes', array( $this, 'add_meta_box' ), 10, 2 );
        add_action( 'wp_ajax_dtsc_special_trip_action', array( $this, 'ajax_action' ) );
        add_action( 'admin_notices', array( $this, 'pending_notice' ) );

        // Orders list: "Fulfilment" column (HPOS and legacy order screens).
        add_filter( 'manage_woocommerce_page_wc-orders_columns', array( $this, 'add_list_column' ), 20 );
        add_action( 'manage_woocommerce_page_wc-orders_custom_column', array( $this, 'render_list_column' ), 10, 2 );
        add_filter( 'manage_edit-shop_order_columns', array( $this, 'add_list_column' ), 20 );
        add_action( 'manage_shop_order_posts_custom_column', array( $this, 'render_list_column' ), 10, 2 );

        // Mark the request paid when its delivery-fee order is paid.
        add_action( 'woocommerce_order_status_changed', array( $this, 'on_status_changed' ), 10, 4 );

        // Intro line on the payment-request email for the delivery-fee order.
        add_action( 'woocommerce_email_before_order_table', array( $this, 'email_intro' ), 5, 4 );
    }

    /* ═══════════════════════════════════════════════════════
     * SETTINGS / ESTIMATE
     * ═══════════════════════════════════════════════════════ */

    public static function enabled() {
        return 'no' !== get_option( 'dtsc_special_trip_enabled', 'yes' );
    }

    public static function rate_per_km() {
        $r = (float) get_option( 'dtsc_special_trip_rate_per_km', 0 );
        if ( $r <= 0 ) {
            $r = DTSC_Delivery_Pricing::settings()['rate_per_km'];
        }
        return $r;
    }

    public static function estimate( $road_km ) {
        return (float) round( round( max( 0, (float) $road_km ), 1 ) * self::rate_per_km() );
    }

    /**
     * A quote can become a special trip request only when the address was
     * found and is simply too far.
     */
    public static function quote_allows_request( $quote ) {
        return self::enabled()
            && is_array( $quote )
            && isset( $quote['code'] ) && 'out_of_range' === $quote['code']
            && null !== $quote['distance_km'];
    }

    /**
     * Extra data for the browser on an out-of-range quote.
     */
    public static function payload_for_quote( $quote ) {
        if ( ! self::quote_allows_request( $quote ) ) {
            return null;
        }
        $est = self::estimate( $quote['distance_km'] );
        return array(
            'estimate'           => $est,
            'estimate_formatted' => self::money( $est ),
        );
    }

    public static function posted_request() {
        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        return isset( $_POST['dtsc_special_trip'] ) && 'yes' === $_POST['dtsc_special_trip'];
    }

    public static function money( $amount ) {
        return html_entity_decode( wp_strip_all_tags( wc_price( $amount ) ), ENT_QUOTES, 'UTF-8' );
    }

    /* ═══════════════════════════════════════════════════════
     * CHECKOUT
     * ═══════════════════════════════════════════════════════ */

    public function save_request( $order, $data ) {
        if ( ! self::posted_request() ) {
            return;
        }
        $quote = DTSC_Delivery_Pricing::get_session_quote();
        if ( ! self::quote_allows_request( $quote ) ) {
            return; // validation already rejected anything else
        }

        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $note = isset( $_POST['dtsc_special_trip_note'] ) ? sanitize_textarea_field( wp_unslash( $_POST['dtsc_special_trip_note'] ) ) : '';
        $est  = self::estimate( $quote['distance_km'] );

        $order->update_meta_data( self::META_STATUS, 'requested' );
        $order->update_meta_data( self::META_DISTANCE, (float) $quote['distance_km'] );
        $order->update_meta_data( self::META_ESTIMATE, $est );
        $order->update_meta_data( self::META_RATE, self::rate_per_km() );
        if ( $note !== '' ) {
            $order->update_meta_data( self::META_NOTE, $note );
        }

        // Internal note, added once the order has an ID.
        $order_note = sprintf(
            "Special trip quote requested.\nDistance: %s km (outside the %s km delivery radius).\nEstimate shown to customer: %s (not charged).%s\nApprove or decline in the Special trip request box on this order.",
            DTSC_Delivery_Pricing::fmt_km( $quote['distance_km'] ),
            DTSC_Delivery_Pricing::fmt_km( $quote['max_km'] ),
            self::money( $est ),
            $note !== '' ? "\nCustomer note: " . $note : ''
        );
        add_action( 'woocommerce_checkout_order_created', function ( $created ) use ( $order, $order_note ) {
            if ( $created->get_id() === $order->get_id() ) {
                $created->add_order_note( $order_note );
            }
        } );
    }

    /* ═══════════════════════════════════════════════════════
     * CUSTOMER-FACING SUMMARY (thank-you page, emails, packing slip)
     * ═══════════════════════════════════════════════════════ */

    public static function status( $order ) {
        $s = (string) $order->get_meta( self::META_STATUS );
        return in_array( $s, array( 'requested', 'approved', 'declined', 'paid' ), true ) ? $s : '';
    }

    /**
     * One line describing the delivery fee for the customer.
     */
    public static function customer_fee_line( $order ) {
        $est = (float) $order->get_meta( self::META_ESTIMATE );
        $fee = (float) $order->get_meta( self::META_FEE );
        switch ( self::status( $order ) ) {
            case 'requested':
                return sprintf( 'Quote pending. Estimated %s, not charged yet. We will confirm and send you a separate payment link for delivery.', self::money( $est ) );
            case 'approved':
                return sprintf( 'Approved: %s. A payment link for the delivery fee has been emailed to you.', self::money( $fee ) );
            case 'paid':
                return sprintf( 'Paid: %s.', self::money( $fee ) );
            case 'declined':
                return 'Unfortunately we cannot deliver to this address. Please contact us to arrange collection.';
        }
        return '';
    }

    /* ═══════════════════════════════════════════════════════
     * ADMIN
     * ═══════════════════════════════════════════════════════ */

    private static function order_from( $post_or_order ) {
        if ( $post_or_order instanceof WC_Order ) {
            return $post_or_order;
        }
        if ( $post_or_order instanceof WP_Post ) {
            return wc_get_order( $post_or_order->ID );
        }
        return null;
    }

    public function add_meta_box( $screen_id, $post_or_order ) {
        if ( ! in_array( $screen_id, array( 'shop_order', 'woocommerce_page_wc-orders' ), true ) ) {
            return;
        }
        $order = self::order_from( $post_or_order );
        if ( ! $order ) {
            return;
        }
        if ( self::status( $order ) ) {
            add_meta_box( 'dtsc-special-trip', 'Special trip request', array( $this, 'render_meta_box' ), $screen_id, 'side', 'high' );
        } elseif ( $order->get_meta( self::META_PARENT ) ) {
            add_meta_box( 'dtsc-special-trip', 'Special trip delivery fee', array( $this, 'render_payment_order_box' ), $screen_id, 'side', 'high' );
        }
    }

    public function render_payment_order_box( $post_or_order ) {
        $order  = self::order_from( $post_or_order );
        $parent = wc_get_order( (int) $order->get_meta( self::META_PARENT ) );
        echo '<p>This order is the delivery fee for a special trip.</p>';
        if ( $parent ) {
            printf( '<p><a href="%s">View original order #%s &rarr;</a></p>', esc_url( $parent->get_edit_order_url() ), esc_html( $parent->get_order_number() ) );
        }
    }

    public function render_meta_box( $post_or_order ) {
        $order    = self::order_from( $post_or_order );
        $status   = self::status( $order );
        $distance = $order->get_meta( self::META_DISTANCE );
        $estimate = (float) $order->get_meta( self::META_ESTIMATE );
        $rate     = (float) $order->get_meta( self::META_RATE );
        $note     = $order->get_meta( self::META_NOTE );
        $fee      = (float) $order->get_meta( self::META_FEE );
        $pay      = wc_get_order( (int) $order->get_meta( self::META_PAY_ID ) );
        $nonce    = wp_create_nonce( 'dtsc_special_trip_' . $order->get_id() );

        $labels = array(
            'requested' => array( 'Awaiting your approval', '#b26200' ),
            'approved'  => array( 'Approved, awaiting payment', '#2271b1' ),
            'paid'      => array( 'Delivery fee paid', '#008a20' ),
            'declined'  => array( 'Declined', '#b32d2e' ),
        );
        $addr = trim( implode( ', ', array_filter( array( $order->get_shipping_address_1(), $order->get_shipping_address_2(), $order->get_shipping_city(), $order->get_shipping_postcode() ) ) ) );

        echo '<div class="dtsc-st-box">';
        printf( '<p style="margin-top:0;"><strong style="color:%s;">%s</strong></p>', esc_attr( $labels[ $status ][1] ), esc_html( $labels[ $status ][0] ) );
        if ( $addr ) {
            echo '<p><strong>Deliver to:</strong><br>' . esc_html( $addr ) . '</p>';
        }
        if ( $distance !== '' ) {
            echo '<p><strong>Distance:</strong> ' . esc_html( DTSC_Delivery_Pricing::fmt_km( $distance ) ) . ' km by road</p>';
        }
        echo '<p><strong>Estimate shown:</strong> ' . esc_html( self::money( $estimate ) )
            . ( $rate ? ' <span style="color:#646970;">(' . esc_html( self::money( $rate ) ) . '/km)</span>' : '' ) . '</p>';
        if ( $note ) {
            echo '<p><strong>Customer note:</strong><br>' . esc_html( $note ) . '</p>';
        }

        if ( 'requested' === $status ) {
            $default_decline = "We're sorry, we can't deliver to your address for this order. Your order can be collected from our bakery studio in Faerie Glen instead. Please reply to this email or contact us if you'd like to make another plan.";
            ?>
            <hr />
            <p><label for="dtsc-st-fee"><strong>Delivery fee to charge (R)</strong></label><br>
                <input type="number" id="dtsc-st-fee" min="1" step="0.01" value="<?php echo esc_attr( $estimate ); ?>" style="width:100%;" /></p>
            <p><button type="button" class="button button-primary dtsc-st-act" data-act="approve" style="width:100%;">Approve &amp; email payment link</button></p>
            <p style="color:#646970;font-size:12px;margin-top:-4px;">Creates a separate order for the delivery fee and emails the customer a link to pay it.</p>
            <hr />
            <p><label for="dtsc-st-msg"><strong>Decline message to customer</strong></label><br>
                <textarea id="dtsc-st-msg" rows="4" style="width:100%;"><?php echo esc_textarea( $default_decline ); ?></textarea></p>
            <p><button type="button" class="button dtsc-st-act" data-act="decline" style="width:100%;">Decline &amp; email customer</button></p>
            <?php
        } elseif ( in_array( $status, array( 'approved', 'paid' ), true ) ) {
            echo '<p><strong>Approved fee:</strong> ' . esc_html( self::money( $fee ) ) . '</p>';
            if ( $pay ) {
                printf( '<p><strong>Delivery fee order:</strong> <a href="%s">#%s</a> (%s)</p>', esc_url( $pay->get_edit_order_url() ), esc_html( $pay->get_order_number() ), esc_html( wc_get_order_status_name( $pay->get_status() ) ) );
                if ( 'approved' === $status && $pay->needs_payment() ) {
                    echo '<p><strong>Payment link:</strong><br><input type="text" readonly value="' . esc_attr( $pay->get_checkout_payment_url() ) . '" style="width:100%;" onclick="this.select();" /></p>';
                    echo '<p><button type="button" class="button dtsc-st-act" data-act="resend" style="width:100%;">Resend payment link</button></p>';
                }
            }
        }
        echo '<div class="dtsc-st-msg" style="display:none;margin-top:8px;"></div></div>';
        ?>
        <script>
        (function () {
            var box = document.querySelector('#dtsc-special-trip .dtsc-st-box');
            if (!box) { return; }
            box.querySelectorAll('.dtsc-st-act').forEach(function (btn) {
                btn.addEventListener('click', function () {
                    var act = btn.getAttribute('data-act');
                    var data = { action: 'dtsc_special_trip_action', act: act, order_id: <?php echo (int) $order->get_id(); ?>, nonce: <?php echo wp_json_encode( $nonce ); ?> };
                    if (act === 'approve') {
                        var fee = parseFloat((document.getElementById('dtsc-st-fee') || {}).value);
                        if (!(fee > 0)) { alertBox('Enter the delivery fee to charge.'); return; }
                        if (!window.confirm('Email the customer a payment link for R' + fee.toFixed(2) + '?')) { return; }
                        data.fee = fee;
                    }
                    if (act === 'decline') {
                        data.message = (document.getElementById('dtsc-st-msg') || {}).value || '';
                        if (!window.confirm('Decline this special trip and email the customer?')) { return; }
                    }
                    box.querySelectorAll('.dtsc-st-act').forEach(function (b) { b.disabled = true; });
                    fetch(<?php echo wp_json_encode( admin_url( 'admin-ajax.php' ) ); ?>, { method: 'POST', credentials: 'same-origin', body: new URLSearchParams(data) })
                        .then(function (r) { return r.json(); })
                        .then(function (resp) {
                            if (resp && resp.success) { window.location.reload(); return; }
                            alertBox((resp && resp.data && resp.data.message) || 'Something went wrong.');
                            box.querySelectorAll('.dtsc-st-act').forEach(function (b) { b.disabled = false; });
                        })
                        .catch(function () {
                            alertBox('Request failed.');
                            box.querySelectorAll('.dtsc-st-act').forEach(function (b) { b.disabled = false; });
                        });
                });
            });
            function alertBox(msg) {
                var m = box.querySelector('.dtsc-st-msg');
                m.textContent = msg; m.style.display = 'block'; m.style.color = '#b32d2e';
            }
        })();
        </script>
        <?php
    }

    public function ajax_action() {
        $order_id = isset( $_POST['order_id'] ) ? absint( $_POST['order_id'] ) : 0;
        if ( ! current_user_can( 'edit_shop_orders' ) || ! check_ajax_referer( 'dtsc_special_trip_' . $order_id, 'nonce', false ) ) {
            wp_send_json_error( array( 'message' => 'Not allowed.' ), 403 );
        }
        $order = wc_get_order( $order_id );
        if ( ! $order || ! self::status( $order ) ) {
            wp_send_json_error( array( 'message' => 'This order has no special trip request.' ) );
        }
        $act = isset( $_POST['act'] ) ? sanitize_key( $_POST['act'] ) : '';

        if ( 'approve' === $act ) {
            $fee    = isset( $_POST['fee'] ) ? round( (float) $_POST['fee'], 2 ) : 0;
            $result = self::approve( $order, $fee );
        } elseif ( 'decline' === $act ) {
            $msg    = isset( $_POST['message'] ) ? sanitize_textarea_field( wp_unslash( $_POST['message'] ) ) : '';
            $result = self::decline( $order, $msg );
        } elseif ( 'resend' === $act ) {
            $result = self::resend( $order );
        } else {
            $result = new WP_Error( 'act', 'Unknown action.' );
        }

        if ( is_wp_error( $result ) ) {
            wp_send_json_error( array( 'message' => $result->get_error_message() ) );
        }
        wp_send_json_success();
    }

    /**
     * Approve: create the delivery-fee order and email its payment link.
     *
     * @return WC_Order|WP_Error The delivery-fee order.
     */
    public static function approve( $order, $fee ) {
        if ( 'requested' !== self::status( $order ) ) {
            return new WP_Error( 'state', 'This request has already been handled.' );
        }
        if ( $fee <= 0 ) {
            return new WP_Error( 'fee', 'Enter a delivery fee greater than zero.' );
        }

        $pay = wc_create_order( array(
            'customer_id' => $order->get_customer_id(),
            'created_via' => self::CREATED_VIA,
        ) );
        if ( is_wp_error( $pay ) ) {
            return $pay;
        }
        $pay->set_currency( $order->get_currency() );
        $pay->set_address( $order->get_address( 'billing' ), 'billing' );
        $pay->set_address( $order->get_address( 'shipping' ), 'shipping' );

        $item = new WC_Order_Item_Fee();
        $item->set_name( sprintf( 'Special trip delivery for order #%s', $order->get_order_number() ) );
        $item->set_amount( $fee );
        $item->set_total( $fee );
        $item->set_tax_status( 'none' ); // not VAT registered
        $pay->add_item( $item );

        $pay->update_meta_data( self::META_PARENT, $order->get_id() );
        foreach ( array( '_dtsc_delivery_date', '_dtsc_delivery_time' ) as $k ) {
            if ( $order->get_meta( $k ) ) {
                $pay->update_meta_data( $k, $order->get_meta( $k ) );
            }
        }
        $pay->calculate_totals( false );
        $pay->set_status( 'pending' );
        $pay->save();

        $order->update_meta_data( self::META_STATUS, 'approved' );
        $order->update_meta_data( self::META_FEE, $fee );
        $order->update_meta_data( self::META_PAY_ID, $pay->get_id() );
        $order->save();

        self::send_payment_email( $pay );
        $order->add_order_note( sprintf(
            "Special trip approved at %s by %s. Delivery fee order #%s created and payment link emailed to the customer:\n%s",
            self::money( $fee ),
            wp_get_current_user()->display_name ? wp_get_current_user()->display_name : 'admin',
            $pay->get_order_number(),
            $pay->get_checkout_payment_url()
        ) );
        $pay->add_order_note( sprintf( 'Delivery fee for special trip on order #%s. Payment link emailed to the customer.', $order->get_order_number() ) );

        return $pay;
    }

    public static function decline( $order, $message ) {
        if ( 'requested' !== self::status( $order ) ) {
            return new WP_Error( 'state', 'This request has already been handled.' );
        }
        if ( trim( $message ) === '' ) {
            return new WP_Error( 'msg', 'Enter a message for the customer.' );
        }
        $order->update_meta_data( self::META_STATUS, 'declined' );
        $order->save();
        // Customer note: WooCommerce emails it to the customer.
        $order->add_order_note( $message, 1, true );
        $order->add_order_note( 'Special trip declined. The customer was emailed the note above.' );
        return true;
    }

    public static function resend( $order ) {
        $pay = wc_get_order( (int) $order->get_meta( self::META_PAY_ID ) );
        if ( 'approved' !== self::status( $order ) || ! $pay || ! $pay->needs_payment() ) {
            return new WP_Error( 'state', 'There is no unpaid delivery fee to send.' );
        }
        self::send_payment_email( $pay );
        $order->add_order_note( 'Special trip payment link re-sent to the customer.' );
        return true;
    }

    private static function send_payment_email( $pay ) {
        $emails = WC()->mailer()->get_emails();
        if ( isset( $emails['WC_Email_Customer_Invoice'] ) ) {
            $emails['WC_Email_Customer_Invoice']->trigger( $pay->get_id(), $pay );
        }
    }

    /**
     * Intro line on the payment-request email so the customer knows what it is.
     */
    public function email_intro( $order, $sent_to_admin, $plain_text, $email ) {
        if ( $sent_to_admin || ! $order instanceof WC_Order || ! $order->get_meta( self::META_PARENT ) ) {
            return;
        }
        $parent = wc_get_order( (int) $order->get_meta( self::META_PARENT ) );
        $num    = $parent ? $parent->get_order_number() : '';
        $text   = sprintf( 'Good news: we can deliver your order #%s. This is the delivery fee for your special trip delivery. Please pay it using the link in this email to confirm delivery.', $num );
        if ( $plain_text ) {
            echo $text . "\n\n"; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
        } else {
            echo '<p>' . esc_html( $text ) . '</p>';
        }
    }

    /**
     * Delivery-fee order paid: mark the original request paid.
     */
    public function on_status_changed( $order_id, $from, $to, $order ) {
        if ( ! in_array( $to, array( 'processing', 'completed' ), true ) || ! $order instanceof WC_Order ) {
            return;
        }
        $parent_id = (int) $order->get_meta( self::META_PARENT );
        if ( ! $parent_id ) {
            return;
        }
        $parent = wc_get_order( $parent_id );
        if ( ! $parent || 'approved' !== self::status( $parent ) ) {
            return;
        }
        $parent->update_meta_data( self::META_STATUS, 'paid' );
        $parent->save();
        $parent->add_order_note( sprintf( 'Special trip delivery fee paid (order #%s). Delivery confirmed.', $order->get_order_number() ) );
    }

    /**
     * Add a "Fulfilment" column after the order status.
     */
    public function add_list_column( $columns ) {
        $out = array();
        foreach ( $columns as $key => $label ) {
            $out[ $key ] = $label;
            if ( 'order_status' === $key ) {
                $out['dtsc_fulfilment'] = 'Fulfilment';
            }
        }
        if ( ! isset( $out['dtsc_fulfilment'] ) ) {
            $out['dtsc_fulfilment'] = 'Fulfilment';
        }
        return $out;
    }

    /**
     * Collection, Delivery (with distance), or special trip status.
     *
     * @param string       $column
     * @param WC_Order|int $order_or_id HPOS passes the order, legacy the post ID.
     */
    public function render_list_column( $column, $order_or_id ) {
        if ( 'dtsc_fulfilment' !== $column ) {
            return;
        }
        $order = $order_or_id instanceof WC_Order ? $order_or_id : wc_get_order( $order_or_id );
        if ( ! $order ) {
            return;
        }
        if ( $order->get_meta( self::META_PARENT ) ) {
            echo '<span style="color:#646970;">Special trip fee</span>';
            return;
        }
        $status = self::status( $order );
        if ( $status ) {
            $badges = array(
                'requested' => array( 'Special trip: approve', '#f0c33c', '#4a3300' ),
                'approved'  => array( 'Special trip: awaiting payment', '#c5d9ed', '#1d3a57' ),
                'paid'      => array( 'Special trip: paid', '#c6e1c6', '#2c4f2c' ),
                'declined'  => array( 'Special trip: declined', '#e5e5e5', '#50575e' ),
            );
            printf(
                '<mark style="display:inline-block;padding:2px 8px;border-radius:4px;background:%s;color:%s;font-weight:600;white-space:nowrap;">%s</mark>',
                esc_attr( $badges[ $status ][1] ),
                esc_attr( $badges[ $status ][2] ),
                esc_html( $badges[ $status ][0] )
            );
            return;
        }
        $method = $order->get_meta( '_dtsc_delivery_method' );
        if ( in_array( $method, array( 'collect', 'collection' ), true ) ) {
            echo 'Collection';
        } elseif ( $method ) {
            $km = $order->get_meta( '_dtsc_delivery_distance_km' );
            echo 'Delivery' . ( $km !== '' ? ' <span style="color:#646970;">(' . esc_html( DTSC_Delivery_Pricing::fmt_km( $km ) ) . ' km)</span>' : '' );
        }
    }

    /**
     * Admin notice listing requests awaiting approval. Shows on the
     * Dashboard and WooCommerce screens (WooCommerce may collect notices
     * on its own pages into its notice area; the orders list column is
     * the always-visible marker).
     */
    public function pending_notice() {
        if ( ! current_user_can( 'edit_shop_orders' ) || ! function_exists( 'get_current_screen' ) ) {
            return;
        }
        $screen = get_current_screen();
        if ( ! $screen || ( strpos( (string) $screen->id, 'woocommerce' ) === false && strpos( (string) $screen->id, 'shop_order' ) === false && 'dashboard' !== $screen->id ) ) {
            return;
        }
        $orders = wc_get_orders( array(
            'limit'      => 20,
            'status'     => array( 'pending', 'processing', 'on-hold', 'completed' ),
            'meta_query' => array( // phpcs:ignore WordPress.DB.SlowDBQuery.slow_db_query_meta_query
                array( 'key' => self::META_STATUS, 'value' => 'requested' ),
            ),
        ) );
        if ( ! $orders ) {
            return;
        }
        $links = array_map( function ( $o ) {
            return sprintf( '<a href="%s">#%s</a>', esc_url( $o->get_edit_order_url() ), esc_html( $o->get_order_number() ) );
        }, $orders );
        printf(
            '<div class="notice notice-warning"><p><strong>Special trip requests awaiting approval:</strong> %s. Open the order to approve or decline.</p></div>',
            implode( ', ', $links ) // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped
        );
    }
}
