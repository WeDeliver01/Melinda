<?php
/**
 * Order meta handler for Melinda's Kitchen Checkout.
 *
 * Saves checkout data to order meta and displays it on:
 *   - WooCommerce admin order screen
 *   - Customer order confirmation (thank-you) page
 *   - Order confirmation emails (HTML + plain text)
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

class DTSC_Order_Meta {

    /** Collection store address (hardcoded to match the checkout template). */
    const STORE_NAME    = "Melinda's Kitchen";
    const STORE_ADDRESS = 'Faerie Glen, Pretoria';
    const STORE_MAP_URL = 'https://www.google.com/maps/dir/?api=1&destination=Melinda%27s+Kitchen+Faerie+Glen+Pretoria+South+Africa';

    /**
     * Full collection address, shown only in order emails (never at checkout).
     * Set under WooCommerce > Melinda's Kitchen Checkout > Collection.
     *
     * @return string[] Address lines, empty when not configured.
     */
    public static function collection_address_lines() {
        $raw = (string) get_option( 'dtsc_collection_address', '' );
        return array_values( array_filter( array_map( 'trim', preg_split( '/\r\n|\r|\n/', $raw ) ) ) );
    }

    /** Google Maps directions link for the configured collection address. */
    public static function collection_map_url( array $lines ) {
        return 'https://www.google.com/maps/dir/?api=1&destination=' . rawurlencode( implode( ', ', $lines ) );
    }

    public function __construct() {
        add_action( 'woocommerce_checkout_create_order', array( $this, 'save_order_meta' ), 10, 2 );
        // Run LATE to strip ALL third-party shipping from every order.
        // Our delivery cost is added as a WC cart fee, not a shipping line item.
        add_action( 'woocommerce_checkout_create_order', array( $this, 'strip_all_third_party_shipping' ), 9999, 2 );
        // Backstop: after the order has been built and the cart fees have been
        // copied onto it, verify that a delivery order actually has a Delivery
        // fee. If the primary cart-fee path (dtsc_add_shipping_as_fee) missed
        // it for any reason — race condition, hook ordering, third-party fee
        // remover — add the fee here from the meta we just persisted. Runs
        // before payment processing so the customer is charged the correct
        // total. See ensure_delivery_fee_safety_net() for details.
        add_action( 'woocommerce_checkout_order_created', array( $this, 'ensure_delivery_fee_safety_net' ), 5, 1 );
        add_action( 'woocommerce_admin_order_data_after_shipping_address', array( $this, 'display_admin_meta' ) );

        // Thank-you page and order-details page.
        add_action( 'woocommerce_order_details_after_order_table', array( $this, 'display_customer_details' ) );

        // Order emails.
        add_action( 'woocommerce_email_after_order_table', array( $this, 'display_email_details' ), 10, 4 );

        // Packing slips — add delivery details.
        // WooCommerce PDF Invoices & Packing Slips (by Ewout / WP Overnight)
        add_action( 'wpo_wcpdf_after_order_data', array( $this, 'display_packing_slip_details' ), 10, 2 );
        add_action( 'wpo_wcpdf_after_order_details', array( $this, 'display_packing_slip_details' ), 10, 2 );
        // WooCommerce Print Invoice & Delivery Notes
        add_action( 'wcdn_order_info_fields', array( $this, 'add_wcdn_delivery_fields' ), 10, 2 );
        // Generic — also display on the order meta box print view
        add_action( 'woocommerce_admin_order_data_after_order_details', array( $this, 'display_print_delivery_details' ) );
    }

    /**
     * Late-priority hook: strip ALL third-party shipping line items from every order.
     *
     * Our delivery cost is added as a WC cart fee ("Delivery"), so it's already
     * included in the order total. Any shipping line items added by other plugins
     * would double-charge the customer.
     */
    public function strip_all_third_party_shipping( $order, $data ) {
        // Remove ALL shipping line items — delivery cost is handled via the "Delivery" cart fee.
        foreach ( $order->get_items( 'shipping' ) as $item_id => $item ) {
            $order->remove_item( $item_id );
        }
        $order->set_shipping_total( 0 );
        $order->set_shipping_tax( 0 );
    }

    /**
     * Backstop: ensures every delivery order has a Delivery fee.
     *
     * The primary path adds the fee during cart-total calculation via
     * dtsc_add_shipping_as_fee (hook: woocommerce_cart_calculate_fees).
     * That path can miss the fee in narrow race conditions where the
     * cart's session state lags behind the user's intent at the moment
     * of order submission.
     *
     * This hook runs later, on woocommerce_checkout_order_created — after
     * the order has been fully built and cart fees have been copied onto
     * it. At that point we know exactly what the order looks like and can
     * correct it before payment processing reads the total. Concretely:
     *
     *   - if _dtsc_delivery_method is 'delivery', AND
     *   - _dtsc_shipping_cost is a positive number, AND
     *   - the order has no "Delivery" fee line,
     *
     * then we add the fee, recalc totals, and log a 'fee.safety_net'
     * warning so the recurrence is visible in the error log. If any of
     * those conditions don't hold (i.e. the primary path worked, or it
     * was a regular collection order) this method is a read-and-bail.
     *
     * Runs at priority 5 so the order total is final before any
     * downstream logic runs.
     */
    public function ensure_delivery_fee_safety_net( $order ) {
        if ( ! $order instanceof WC_Order ) {
            return;
        }

        // Read delivery method from the meta save_order_meta wrote on
        // woocommerce_checkout_create_order — that ran before this hook.
        $delivery_method = (string) $order->get_meta( '_dtsc_delivery_method' );
        if ( $delivery_method !== 'delivery' ) {
            return; // Regular collection: no delivery fee expected.
        }

        $expected_cost = floatval( $order->get_meta( '_dtsc_shipping_cost' ) );
        if ( $expected_cost <= 0 ) {
            return; // No cost to apply (quote may never have succeeded).
        }

        // Is a Delivery fee already on the order?
        foreach ( $order->get_fees() as $fee_item ) {
            $name = (string) $fee_item->get_name();
            if ( $name === __( 'Delivery', 'delicate-two-step-checkout' ) || $name === 'Delivery' ) {
                return; // Primary path worked. Nothing to do.
            }
        }

        // Primary path missed it. Add the fee directly on the order.
        dtsc_log(
            'fee.safety_net',
            sprintf(
                'Order #%d was missing the Delivery fee at order-created. Adding R%.2f from _dtsc_shipping_cost meta.',
                $order->get_id(),
                $expected_cost
            ),
            'warning'
        );

        $fee = new WC_Order_Item_Fee();
        $fee->set_name( __( 'Delivery', 'delicate-two-step-checkout' ) );
        $fee->set_amount( $expected_cost );
        $fee->set_total( $expected_cost );
        $fee->set_tax_status( 'none' ); // business is not VAT registered — never tax the delivery fee
        $fee->set_tax_class( '' );
        $order->add_item( $fee );

        // Recalculate so the new fee flows into order_total / tax lines.
        // calculate_totals() defaults to recalculating taxes too.
        $order->calculate_totals();
        $order->save();
    }

    /* ═══════════════════════════════════════════════════════
     * SAVE ORDER META
     * ═══════════════════════════════════════════════════════ */
    public function save_order_meta( $order, $data ) {
        // Google Places data.
        $fields = array(
            'shipping_place_id'  => 'sanitize_text_field',
            'shipping_latitude'  => 'floatval',
            'shipping_longitude' => 'floatval',
            'billing_place_id'   => 'sanitize_text_field',
            'billing_latitude'   => 'floatval',
            'billing_longitude'  => 'floatval',
        );

        foreach ( $fields as $key => $sanitizer ) {
            // phpcs:ignore WordPress.Security.NonceVerification.Missing
            $value = isset( $_POST[ $key ] ) ? $sanitizer( wp_unslash( $_POST[ $key ] ) ) : '';
            if ( ! empty( $value ) ) {
                $order->update_meta_data( '_dtsc_' . $key, $value );
            }
        }

        // Delivery method: 'delivery' or 'collect'.
        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $delivery_method = isset( $_POST['dtsc_delivery_method'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_delivery_method'] ) ) : 'delivery';
        $is_collect      = in_array( $delivery_method, array( 'collect', 'collection' ), true );
        $order->update_meta_data( '_dtsc_delivery_method', $is_collect ? 'collect' : 'delivery' );

        // In-house delivery charge: record how it was worked out. The quote was
        // (re)calculated server-side from this order's shipping address in
        // DTSC_Delivery_Pricing::reprice_on_checkout(); the charge itself is
        // the "Delivery" cart fee already copied onto the order.
        $quote = DTSC_Delivery_Pricing::get_session_quote();
        if ( ! $is_collect && $quote && ! empty( $quote['ok'] ) ) {
            $order->update_meta_data( '_dtsc_shipping_cost', (float) $quote['fee'] );
            $order->update_meta_data( '_dtsc_delivery_distance_km', (float) $quote['distance_km'] );
            if ( null !== $quote['straight_km'] ) {
                $order->update_meta_data( '_dtsc_delivery_straight_km', (float) $quote['straight_km'] );
            }
            $order->update_meta_data( '_dtsc_delivery_rate_per_km', (float) $quote['rate_per_km'] );
            $order->update_meta_data( '_dtsc_delivery_max_km', (float) $quote['max_km'] );
            $order->update_meta_data( '_dtsc_delivery_radius_mode', $quote['radius_mode'] );
            if ( (float) $quote['min_fee'] > 0 ) {
                $order->update_meta_data( '_dtsc_delivery_min_fee', (float) $quote['min_fee'] );
            }
        }
        DTSC_Delivery_Pricing::set_session_quote( null );

        // Delivery date & time from scheduler.
        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $delivery_date = isset( $_POST['dtsc_delivery_date'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_delivery_date'] ) ) : '';
        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $delivery_time = isset( $_POST['dtsc_delivery_time'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_delivery_time'] ) ) : '';
        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $split_delivery = isset( $_POST['dtsc_split_delivery'] ) ? 'yes' : 'no';

        if ( $delivery_date ) {
            $order->update_meta_data( '_dtsc_delivery_date', $delivery_date );
        }
        if ( $delivery_time ) {
            $order->update_meta_data( '_dtsc_delivery_time', $delivery_time );
        }
        if ( $split_delivery === 'yes' ) {
            $order->update_meta_data( '_dtsc_split_delivery', 'yes' );
        }

        // Recipient & delivery phone.
        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $self_receiving = isset( $_POST['dtsc_self_receiving'] ) ? 'yes' : 'no';
        $order->update_meta_data( '_dtsc_self_receiving', $self_receiving );

        if ( $self_receiving === 'no' ) {
            // phpcs:ignore WordPress.Security.NonceVerification.Missing
            $recipient_name = isset( $_POST['dtsc_recipient_name'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_recipient_name'] ) ) : '';
            // phpcs:ignore WordPress.Security.NonceVerification.Missing
            $recipient_phone = isset( $_POST['dtsc_recipient_phone'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_recipient_phone'] ) ) : '';
            if ( $recipient_name ) {
                $order->update_meta_data( '_dtsc_recipient_name', $recipient_name );

                // Split "First Last" into shipping_first_name / shipping_last_name
                // so the delivery address (and anything printed from it) shows
                // the actual recipient, not the buyer. The buyer's name stays on
                // billing_first_name / billing_last_name — the two never mix.
                $parts = preg_split( '/\s+/', trim( $recipient_name ), 2 );
                if ( ! empty( $parts[0] ) ) {
                    $order->set_shipping_first_name( $parts[0] );
                }
                $order->set_shipping_last_name( isset( $parts[1] ) ? $parts[1] : '' );
            }
            if ( $recipient_phone ) {
                $order->update_meta_data( '_dtsc_recipient_phone', $recipient_phone );
                // Newer WC versions support shipping_phone; if available, set it.
                if ( method_exists( $order, 'set_shipping_phone' ) ) {
                    $order->set_shipping_phone( $recipient_phone );
                }
            }
        }

        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $delivery_phone = isset( $_POST['dtsc_delivery_phone'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_delivery_phone'] ) ) : '';
        if ( $delivery_phone ) {
            $order->update_meta_data( '_dtsc_delivery_phone', $delivery_phone );
        }

    }

    /* ═══════════════════════════════════════════════════════
     * HELPER: Format the delivery time range for display.
     *
     * Input can be:
     *   "08:30 - 10:30"   (range from scheduler)
     *   "08:30"           (single time)
     *   ""                (empty)
     *
     * Returns a human-readable time string like "8:30 AM – 10:30 AM".
     * ═══════════════════════════════════════════════════════ */
    private function format_time_range( $time_str ) {
        if ( empty( $time_str ) ) {
            return '';
        }

        // Check if it's a range like "08:30 - 10:30"
        if ( strpos( $time_str, '-' ) !== false ) {
            $parts = array_map( 'trim', explode( '-', $time_str ) );
            $formatted = array();
            foreach ( $parts as $part ) {
                $ts = strtotime( '2000-01-01 ' . $part );
                if ( $ts !== false ) {
                    $formatted[] = date_i18n( get_option( 'time_format' ), $ts );
                } else {
                    $formatted[] = $part;
                }
            }
            return implode( ' to ', $formatted );
        }

        // Single time
        $ts = strtotime( '2000-01-01 ' . $time_str );
        if ( $ts !== false ) {
            return date_i18n( get_option( 'time_format' ), $ts );
        }

        return $time_str;
    }

    /**
     * Format delivery date for display.
     */
    private function format_date( $date_str ) {
        if ( empty( $date_str ) ) {
            return '';
        }
        $ts = strtotime( $date_str );
        if ( $ts === false ) {
            return $date_str;
        }
        return date_i18n( get_option( 'date_format' ), $ts );
    }

    /* ═══════════════════════════════════════════════════════
     * ADMIN ORDER SCREEN
     * ═══════════════════════════════════════════════════════ */
    public function display_admin_meta( $order ) {
        $place_id   = $order->get_meta( '_dtsc_shipping_place_id' );
        $latitude   = $order->get_meta( '_dtsc_shipping_latitude' );
        $longitude  = $order->get_meta( '_dtsc_shipping_longitude' );
        $del_date   = $order->get_meta( '_dtsc_delivery_date' );
        $del_time   = $order->get_meta( '_dtsc_delivery_time' );
        $del_method = $order->get_meta( '_dtsc_delivery_method' );
        $split      = $order->get_meta( '_dtsc_split_delivery' );

        if ( ! $place_id && ! $latitude && ! $del_date && ! $del_method ) {
            return;
        }

        $p = '<p style="margin: 4px 0; font-size: 12px;">';
        $hr = '<hr style="margin: 8px 0; border: none; border-top: 1px solid #e2e4e7;" />';

        echo '<div class="dtsc-admin-meta" style="margin-top: 12px; padding: 10px; background: #f8f9fa; border: 1px solid #e2e4e7; border-radius: 4px;">';
        echo '<h4 style="margin: 0 0 8px; font-size: 13px; color: #1d2327;">Checkout Details</h4>';

        $is_collection = ( $del_method === 'collection' || $del_method === 'collect' );
        if ( $del_method ) {
            $method_label = $is_collection ? '🏬 Collection from Store' : ( DTSC_Special_Trip::status( $order ) ? '🚚 Delivery (special trip, see Special trip request box)' : '🚚 Delivery' );
            echo $p . '<strong>Method:</strong> ' . esc_html( $method_label ) . '</p>';
        }

        if ( $is_collection ) {
            echo $p . '<strong>Store:</strong> ' . esc_html( self::STORE_NAME ) . '</p>';
            echo $p . esc_html( self::STORE_ADDRESS ) . '</p>';
        }

        if ( $del_date ) {
            echo $p . '<strong>📅 ' . ( $is_collection ? 'Collection' : 'Delivery' ) . ' Date:</strong> ' . esc_html( $this->format_date( $del_date ) ) . '</p>';
        }
        if ( $del_time ) {
            echo $p . '<strong>🕐 ' . ( $is_collection ? 'Collection' : 'Delivery' ) . ' Time:</strong> ' . esc_html( $this->format_time_range( $del_time ) ) . '</p>';
        }
        if ( $split === 'yes' ) {
            echo '<p style="margin: 4px 0; font-size: 12px; color: #d63638;"><strong>📦 Split Delivery Requested</strong></p>';
        }

        // How the delivery fee was worked out.
        if ( ! $is_collection ) {
            $fee      = $order->get_meta( '_dtsc_shipping_cost' );
            $km       = $order->get_meta( '_dtsc_delivery_distance_km' );
            $straight = $order->get_meta( '_dtsc_delivery_straight_km' );
            $rate     = $order->get_meta( '_dtsc_delivery_rate_per_km' );
            $min_fee  = $order->get_meta( '_dtsc_delivery_min_fee' );
            if ( $km !== '' || $fee !== '' ) {
                echo $hr;
                if ( $km !== '' ) {
                    $dist = DTSC_Delivery_Pricing::fmt_km( $km ) . ' km by road';
                    if ( $straight !== '' ) {
                        $dist .= ' (' . DTSC_Delivery_Pricing::fmt_km( $straight ) . ' km straight line)';
                    }
                    echo $p . '<strong>📏 Distance:</strong> ' . esc_html( $dist ) . '</p>';
                }
                if ( $rate !== '' ) {
                    echo $p . '<strong>Rate:</strong> ' . wp_kses_post( wc_price( $rate ) ) . ' per km'
                        . ( $min_fee ? ' (minimum ' . wp_kses_post( wc_price( $min_fee ) ) . ')' : '' ) . '</p>';
                }
                if ( $fee !== '' ) {
                    echo $p . '<strong>Delivery fee charged:</strong> ' . wp_kses_post( wc_price( $fee ) ) . '</p>';
                }
            }
        }

        // Recipient info
        $self_receiving  = $order->get_meta( '_dtsc_self_receiving' );
        $recipient_name  = $order->get_meta( '_dtsc_recipient_name' );
        $recipient_phone = $order->get_meta( '_dtsc_recipient_phone' );
        $delivery_phone  = $order->get_meta( '_dtsc_delivery_phone' );

        if ( $self_receiving === 'no' && ( $recipient_name || $recipient_phone ) ) {
            echo $hr;
            echo '<p style="margin: 4px 0; font-size: 12px; color: #d63638;"><strong>⚠️ Someone else is receiving:</strong></p>';
            if ( $recipient_name ) {
                echo $p . '<strong>👤 Recipient:</strong> ' . esc_html( $recipient_name ) . '</p>';
            }
            if ( $recipient_phone ) {
                echo $p . '<strong>📱 Recipient Phone:</strong> ' . esc_html( $recipient_phone ) . '</p>';
            }
        }
        if ( $delivery_phone ) {
            echo $p . '<strong>📞 Alt. Phone:</strong> ' . esc_html( $delivery_phone ) . '</p>';
        }

        // Place data
        if ( $place_id || ( $latitude && $longitude ) ) {
            echo $hr;
        }
        if ( $place_id ) {
            echo $p . '<strong>Place ID:</strong> ' . esc_html( $place_id ) . '</p>';
        }
        if ( $latitude && $longitude ) {
            echo $p . '<strong>Coordinates:</strong> ' . esc_html( $latitude ) . ', ' . esc_html( $longitude ) . '</p>';
            echo $p . '<a href="https://www.google.com/maps?q=' . esc_attr( $latitude ) . ',' . esc_attr( $longitude ) . '" target="_blank" rel="noopener">View on Google Maps &rarr;</a></p>';
        }

        echo '</div>';
    }

    /* ═══════════════════════════════════════════════════════
     * CUSTOMER THANK-YOU / ORDER DETAILS PAGE
     * ═══════════════════════════════════════════════════════ */
    public function display_customer_details( $order ) {
        $del_method = $order->get_meta( '_dtsc_delivery_method' );
        $del_date   = $order->get_meta( '_dtsc_delivery_date' );
        $del_time   = $order->get_meta( '_dtsc_delivery_time' );
        $split      = $order->get_meta( '_dtsc_split_delivery' );

        $is_collection = ( $del_method === 'collection' || $del_method === 'collect' );

        // Always show something for delivery or collection orders
        if ( ! $del_method && ! $del_date ) {
            return;
        }

        if ( $is_collection ) {
            $heading = 'Collection Details';
        } else {
            $heading = 'Delivery Schedule';
        }
        echo '<h2>' . esc_html__( $heading, 'delicate-two-step-checkout' ) . '</h2>';
        echo '<table class="woocommerce-table shop_table"><tbody>';

        // Method
        echo '<tr><th>' . esc_html__( 'Method', 'delicate-two-step-checkout' ) . '</th><td>';
        $st_status = DTSC_Special_Trip::status( $order );
        if ( $is_collection ) {
            echo esc_html__( 'Collection from Store', 'delicate-two-step-checkout' );
        } elseif ( $st_status ) {
            echo esc_html__( 'Delivery (special trip)', 'delicate-two-step-checkout' );
        } else {
            echo esc_html__( 'Delivery', 'delicate-two-step-checkout' );
        }
        echo '</td></tr>';
        if ( ! $is_collection && $st_status ) {
            echo '<tr><th>' . esc_html__( 'Delivery Fee', 'delicate-two-step-checkout' ) . '</th><td>' . esc_html( DTSC_Special_Trip::customer_fee_line( $order ) ) . '</td></tr>';
        }

        // Delivery address for delivery orders
        if ( ! $is_collection ) {
            $shipping = $order->get_address( 'shipping' );
            $addr = trim( ( $shipping['address_1'] ?? '' ) . ' ' . ( $shipping['address_2'] ?? '' ) );
            if ( $addr ) {
                $full_addr = $addr;
                if ( ! empty( $shipping['city'] ) ) $full_addr .= ', ' . $shipping['city'];
                if ( ! empty( $shipping['state'] ) ) $full_addr .= ', ' . $shipping['state'];
                if ( ! empty( $shipping['postcode'] ) ) $full_addr .= ' ' . $shipping['postcode'];
                echo '<tr><th>' . esc_html__( 'Delivery Address', 'delicate-two-step-checkout' ) . '</th><td>' . esc_html( $full_addr ) . '</td></tr>';
            }
        }

        // Collection store address
        if ( $is_collection ) {
            echo '<tr><th>' . esc_html__( 'Collect From', 'delicate-two-step-checkout' ) . '</th><td>';
            echo '<strong>' . esc_html( self::STORE_NAME ) . '</strong><br>';
            echo esc_html__( 'The collection address will be sent to you before your collection date.', 'delicate-two-step-checkout' );
            echo '</td></tr>';
        }

        // Date
        if ( $del_date ) {
            $date_label = $is_collection ? 'Collection Date' : 'Delivery Date';
            echo '<tr><th>' . esc_html__( $date_label, 'delicate-two-step-checkout' ) . '</th><td>' . esc_html( $this->format_date( $del_date ) ) . '</td></tr>';
        }

        // Time
        if ( $del_time ) {
            $time_label = $is_collection ? 'Collection Time' : 'Delivery Time';
            echo '<tr><th>' . esc_html__( $time_label, 'delicate-two-step-checkout' ) . '</th><td>' . esc_html( $this->format_time_range( $del_time ) ) . '</td></tr>';
        }

        // Split delivery
        if ( $split === 'yes' ) {
            echo '<tr><th>' . esc_html__( 'Split Delivery', 'delicate-two-step-checkout' ) . '</th><td>' . esc_html__( 'Requested. We will contact you to arrange dates for each item.', 'delicate-two-step-checkout' ) . '</td></tr>';
        }

        // Alt phone for delivery orders
        if ( ! $is_collection ) {
            $alt_phone = $order->get_meta( '_dtsc_delivery_phone' );
            if ( $alt_phone ) {
                echo '<tr><th>' . esc_html__( 'Alternative Phone', 'delicate-two-step-checkout' ) . '</th><td>' . esc_html( $alt_phone ) . '</td></tr>';
            }
        }

        echo '</tbody></table>';
    }

    /* ═══════════════════════════════════════════════════════
     * ORDER EMAILS (HTML & PLAIN TEXT)
     * ═══════════════════════════════════════════════════════ */
    public function display_email_details( $order, $sent_to_admin, $plain_text, $email ) {
        $del_method = $order->get_meta( '_dtsc_delivery_method' );
        $del_date   = $order->get_meta( '_dtsc_delivery_date' );
        $del_time   = $order->get_meta( '_dtsc_delivery_time' );
        $split      = $order->get_meta( '_dtsc_split_delivery' );

        $is_collection = ( $del_method === 'collection' || $del_method === 'collect' );

        if ( ! $del_method && ! $del_date ) {
            return;
        }

        if ( $is_collection ) {
            $heading = 'Collection Details';
        } else {
            $heading = 'Delivery Schedule';
        }

        if ( $plain_text ) {
            // ── Plain text email ──
            echo "\n" . strtoupper( $heading ) . "\n";
            echo str_repeat( '-', strlen( $heading ) ) . "\n";

            if ( $is_collection ) {
                echo 'Method: Collection from Store' . "\n";
                echo 'Collect From: ' . self::STORE_NAME . "\n";
                $collect_lines = self::collection_address_lines();
                if ( $collect_lines ) {
                    echo 'Collection Address: ' . implode( ', ', $collect_lines ) . "\n";
                    echo 'Directions: ' . self::collection_map_url( $collect_lines ) . "\n";
                } else {
                    echo 'We will send you the collection address before your collection date.' . "\n";
                }
            } else {
                $st_status = DTSC_Special_Trip::status( $order );
                echo ( $st_status ? 'Method: Delivery (special trip)' : 'Method: Delivery' ) . "\n";
                if ( $st_status ) {
                    echo 'Delivery Fee: ' . DTSC_Special_Trip::customer_fee_line( $order ) . "\n";
                    if ( $sent_to_admin && 'requested' === $st_status ) {
                        echo 'ACTION: Approve or decline this special trip in the order screen (Special trip request box).' . "\n";
                    }
                }
                // Show delivery address
                $shipping = $order->get_address( 'shipping' );
                $addr = trim( ( $shipping['address_1'] ?? '' ) . ' ' . ( $shipping['address_2'] ?? '' ) );
                if ( $addr ) {
                    echo 'Delivery Address: ' . $addr;
                    if ( ! empty( $shipping['city'] ) ) echo ', ' . $shipping['city'];
                    if ( ! empty( $shipping['state'] ) ) echo ', ' . $shipping['state'];
                    if ( ! empty( $shipping['postcode'] ) ) echo ' ' . $shipping['postcode'];
                    echo "\n";
                }
            }

            if ( $del_date ) {
                echo ( $is_collection ? 'Collection' : 'Delivery' ) . ' Date: ' . $this->format_date( $del_date ) . "\n";
            }
            if ( $del_time ) {
                echo ( $is_collection ? 'Collection' : 'Delivery' ) . ' Time: ' . $this->format_time_range( $del_time ) . "\n";
            }
            if ( $split === 'yes' ) {
                echo "Split delivery requested. We will contact you to arrange dates.\n";
            }
            // Alt phone for delivery orders
            if ( ! $is_collection ) {
                $alt_phone = $order->get_meta( '_dtsc_delivery_phone' );
                if ( $alt_phone ) {
                    echo 'Alternative Phone: ' . $alt_phone . "\n";
                }
            }
            echo "\n";
        } else {
            // ── HTML email ──
            echo '<h2 style="margin: 18px 0 10px; font-size: 18px; color: #1d2327;">' . esc_html( $heading ) . '</h2>';
            echo '<div style="margin-bottom: 18px; padding: 12px 16px; background: #f8f9fa; border: 1px solid #e2e4e7; border-radius: 4px; font-size: 14px;">';

            // Method
            echo '<p style="margin: 0 0 6px;"><strong>Method:</strong> ';
            $st_status = DTSC_Special_Trip::status( $order );
            if ( $is_collection ) {
                echo 'Collection from Store';
            } elseif ( $st_status ) {
                echo 'Delivery (special trip)';
            } else {
                echo 'Delivery';
            }
            echo '</p>';
            if ( ! $is_collection && $st_status ) {
                echo '<p style="margin: 0 0 6px;"><strong>Delivery Fee:</strong> ' . esc_html( DTSC_Special_Trip::customer_fee_line( $order ) ) . '</p>';
                if ( $sent_to_admin && 'requested' === $st_status ) {
                    echo '<p style="margin: 0 0 6px; padding: 8px 10px; background: #fff8e1; border: 1px solid #ffd54f; border-radius: 4px;"><strong>Action needed:</strong> approve or decline this special trip in the order screen (Special trip request box).</p>';
                }
            }

            // Delivery address for delivery orders
            if ( ! $is_collection ) {
                $shipping = $order->get_address( 'shipping' );
                $addr = trim( ( $shipping['address_1'] ?? '' ) . ' ' . ( $shipping['address_2'] ?? '' ) );
                if ( $addr ) {
                    $full_addr = $addr;
                    if ( ! empty( $shipping['city'] ) ) $full_addr .= ', ' . $shipping['city'];
                    if ( ! empty( $shipping['state'] ) ) $full_addr .= ', ' . $shipping['state'];
                    if ( ! empty( $shipping['postcode'] ) ) $full_addr .= ' ' . $shipping['postcode'];
                    echo '<p style="margin: 0 0 6px;"><strong>Delivery Address:</strong> ' . esc_html( $full_addr ) . '</p>';
                }
            }

            // Collection store info
            if ( $is_collection ) {
                echo '<p style="margin: 0 0 6px;"><strong>Collect From:</strong> ' . esc_html( self::STORE_NAME ) . '</p>';
                $collect_lines = self::collection_address_lines();
                if ( $collect_lines ) {
                    echo '<p style="margin: 0 0 6px;"><strong>Collection Address:</strong><br>' . implode( '<br>', array_map( 'esc_html', $collect_lines ) ) . '</p>';
                    echo '<p style="margin: 0 0 6px;"><a href="' . esc_url( self::collection_map_url( $collect_lines ) ) . '">' . esc_html__( 'Get directions', 'delicate-two-step-checkout' ) . '</a></p>';
                } else {
                    echo '<p style="margin: 0 0 6px; color: #555;">' . esc_html__( 'We will send you the collection address before your collection date.', 'delicate-two-step-checkout' ) . '</p>';
                }
            }

            // Date
            if ( $del_date ) {
                $label = $is_collection ? 'Collection Date' : 'Delivery Date';
                echo '<p style="margin: 0 0 6px;"><strong>' . esc_html( $label ) . ':</strong> ' . esc_html( $this->format_date( $del_date ) ) . '</p>';
            }

            // Time
            if ( $del_time ) {
                $label = $is_collection ? 'Collection Time' : 'Delivery Time';
                echo '<p style="margin: 0 0 6px;"><strong>' . esc_html( $label ) . ':</strong> ' . esc_html( $this->format_time_range( $del_time ) ) . '</p>';
            }

            // Split
            if ( $split === 'yes' ) {
                echo '<p style="margin: 6px 0 0; font-size: 13px; color: #b54300;">Split delivery requested. We will contact you to arrange dates for each item.</p>';
            }

            // Alt phone for delivery orders
            if ( ! $is_collection ) {
                $alt_phone = $order->get_meta( '_dtsc_delivery_phone' );
                if ( $alt_phone ) {
                    echo '<p style="margin: 6px 0 0;"><strong>📞 Alternative Phone:</strong> ' . esc_html( $alt_phone ) . '</p>';
                }
            }

            echo '</div>';
        }
    }

    /* ═══════════════════════════════════════════════════════
     * PACKING SLIPS — Delivery details for shipping orders
     * ═══════════════════════════════════════════════════════ */

    /**
     * Display delivery details on packing slips.
     * Works with WooCommerce PDF Invoices & Packing Slips (wpo_wcpdf_after_order_data).
     *
     * @param string $document_type 'packing-slip', 'invoice', etc.
     * @param object $order WC_Order instance.
     */
    public function display_packing_slip_details( $document_type = '', $order = null ) {
        // Accept both (type, order) and (order) signatures
        if ( $document_type instanceof \WC_Order ) {
            $order = $document_type;
            $document_type = '';
        }
        if ( ! $order ) return;

        $del_method = $order->get_meta( '_dtsc_delivery_method' );
        $is_collection = ( $del_method === 'collection' || $del_method === 'collect' );

        // Only show delivery details for delivery orders (not collection)
        if ( $is_collection ) {
            // Collection — just show store pickup info
            echo '<div style="margin-top: 10px; padding: 8px; border: 1px solid #ddd;">';
            echo '<strong>Collection Order</strong><br>';
            echo 'Collect From: ' . esc_html( self::STORE_NAME ) . '<br>';
            echo esc_html( self::STORE_ADDRESS );
            $del_date = $order->get_meta( '_dtsc_delivery_date' );
            $del_time = $order->get_meta( '_dtsc_delivery_time' );
            if ( $del_date ) echo '<br>Collection Date: ' . esc_html( $this->format_date( $del_date ) );
            if ( $del_time ) echo '<br>Collection Time: ' . esc_html( $this->format_time_range( $del_time ) );
            echo '</div>';
            return;
        }

        // Delivery order — show full delivery details
        $del_date   = $order->get_meta( '_dtsc_delivery_date' );
        $del_time   = $order->get_meta( '_dtsc_delivery_time' );
        $alt_phone  = $order->get_meta( '_dtsc_delivery_phone' );
        $split      = $order->get_meta( '_dtsc_split_delivery' );
        $distance   = $order->get_meta( '_dtsc_delivery_distance_km' );

        // Recipient info
        $self_receiving = $order->get_meta( '_dtsc_self_receiving' );
        $recipient_name = $order->get_meta( '_dtsc_recipient_name' );
        $recipient_phone = $order->get_meta( '_dtsc_recipient_phone' );

        echo '<div style="margin-top: 10px; padding: 8px; border: 1px solid #333; font-size: 11px;">';
        echo '<strong style="font-size: 12px;">DELIVERY DETAILS</strong><br>';
        $st_status = DTSC_Special_Trip::status( $order );
        if ( $st_status ) {
            $st_labels = array( 'requested' => 'AWAITING APPROVAL', 'approved' => 'APPROVED, FEE NOT YET PAID', 'paid' => 'DELIVERY FEE PAID', 'declined' => 'DECLINED, COLLECTION' );
            echo '<strong style="color: #c00;">SPECIAL TRIP: ' . esc_html( $st_labels[ $st_status ] ) . '</strong><br>';
        }

        // Shipping address
        $shipping = $order->get_address( 'shipping' );
        $addr = trim( $shipping['address_1'] . ' ' . ( $shipping['address_2'] ?? '' ) );
        if ( $addr ) {
            echo 'Address: ' . esc_html( $addr ) . '<br>';
            if ( $shipping['city'] ) echo esc_html( $shipping['city'] );
            if ( $shipping['state'] ) echo ', ' . esc_html( $shipping['state'] );
            if ( $shipping['postcode'] ) echo ' ' . esc_html( $shipping['postcode'] );
            echo '<br>';
        }

        if ( $del_date ) echo 'Delivery Date: <strong>' . esc_html( $this->format_date( $del_date ) ) . '</strong><br>';
        if ( $del_time ) echo 'Delivery Time: <strong>' . esc_html( $this->format_time_range( $del_time ) ) . '</strong><br>';
        if ( $distance !== '' ) echo 'Distance: ' . esc_html( DTSC_Delivery_Pricing::fmt_km( $distance ) ) . ' km<br>';

        // Recipient
        if ( $self_receiving === 'no' && $recipient_name ) {
            echo 'Recipient: ' . esc_html( $recipient_name );
            if ( $recipient_phone ) echo ' (' . esc_html( $recipient_phone ) . ')';
            echo '<br>';
        }

        // Contact phones
        $billing_phone = $order->get_billing_phone();
        if ( $billing_phone ) echo 'Phone: ' . esc_html( $billing_phone ) . '<br>';
        if ( $alt_phone ) echo 'Alt Phone: ' . esc_html( $alt_phone ) . '<br>';

        // Split delivery
        if ( $split === 'yes' ) echo '<strong style="color: #c00;">SPLIT DELIVERY REQUESTED</strong><br>';

        // Order note
        $customer_note = $order->get_customer_note();
        if ( $customer_note ) echo 'Note: ' . esc_html( $customer_note ) . '<br>';

        echo '</div>';
    }

    /**
     * Add delivery fields for WooCommerce Print Invoice & Delivery Notes plugin.
     */
    public function add_wcdn_delivery_fields( $fields, $order ) {
        $del_method = $order->get_meta( '_dtsc_delivery_method' );
        $is_collection = ( $del_method === 'collection' || $del_method === 'collect' );

        if ( $is_collection ) {
            $fields['dtsc_method'] = array(
                'label' => 'Method',
                'value' => 'Collection from Store',
            );
            $coll_date = $order->get_meta( '_dtsc_delivery_date' );
            if ( $coll_date ) {
                $fields['dtsc_date'] = array(
                    'label' => 'Collection Date',
                    'value' => $this->format_date( $coll_date ),
                );
            }
            $coll_time = $order->get_meta( '_dtsc_delivery_time' );
            if ( $coll_time ) {
                $fields['dtsc_time'] = array(
                    'label' => 'Collection Time',
                    'value' => $this->format_time_range( $coll_time ),
                );
            }
            return $fields;
        }

        $fields['dtsc_method'] = array(
            'label' => 'Method',
            'value' => DTSC_Special_Trip::status( $order ) ? 'Delivery (special trip)' : 'Delivery',
        );

        $del_date = $order->get_meta( '_dtsc_delivery_date' );
        if ( $del_date ) {
            $fields['dtsc_date'] = array(
                'label' => 'Delivery Date',
                'value' => $this->format_date( $del_date ),
            );
        }

        $del_time = $order->get_meta( '_dtsc_delivery_time' );
        if ( $del_time ) {
            $fields['dtsc_time'] = array(
                'label' => 'Delivery Time',
                'value' => $this->format_time_range( $del_time ),
            );
        }

        $alt_phone = $order->get_meta( '_dtsc_delivery_phone' );
        if ( $alt_phone ) {
            $fields['dtsc_alt_phone'] = array(
                'label' => 'Alt Phone',
                'value' => $alt_phone,
            );
        }

        return $fields;
    }

    /**
     * Display delivery details on the admin order print view.
     */
    public function display_print_delivery_details( $order ) {
        $del_method = $order->get_meta( '_dtsc_delivery_method' );
        if ( ! $del_method || $del_method === 'collect' || $del_method === 'collection' ) {
            return;
        }
        // Only output in print context — check if this is a print view
        // This method is hooked to woocommerce_admin_order_data_after_order_details
        // which fires on the normal admin page too, so we keep it minimal
        $del_date = $order->get_meta( '_dtsc_delivery_date' );
        $del_time = $order->get_meta( '_dtsc_delivery_time' );
        if ( $del_date || $del_time ) {
            echo '<p class="form-field form-field-wide">';
            echo '<strong>Delivery: </strong>';
            if ( $del_date ) echo esc_html( $this->format_date( $del_date ) );
            if ( $del_time ) echo ' at ' . esc_html( $this->format_time_range( $del_time ) );
            echo '</p>';
        }
    }
}
