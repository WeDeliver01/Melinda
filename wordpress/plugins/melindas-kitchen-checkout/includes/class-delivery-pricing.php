<?php
/**
 * In-house delivery pricing for Melinda's Kitchen.
 *
 * Delivery is charged per kilometre from the store, and only offered inside a
 * maximum radius. Both numbers (and the store address) live in the plugin
 * settings: WooCommerce > Melinda's Kitchen Checkout > In-house Delivery.
 *
 * How a fee is worked out:
 *   1. The customer's delivery address is sent to Google (server-side) to get
 *      the driving distance from the store. Routes API is used first; the
 *      legacy Distance Matrix API is the fallback for keys that only have
 *      that enabled.
 *   2. The radius check uses either the road distance (default) or the
 *      straight-line distance, depending on the "Radius measured as" setting.
 *   3. Fee = road km (to 0.1 km) x rate per km, rounded to the nearest rand,
 *      raised to the minimum fee if one is set.
 *
 * The server is the only source of truth for the fee. The browser asks for a
 * quote, but the amount charged is always the one calculated here and kept in
 * the WooCommerce session, and it is recalculated from the submitted address
 * when the order is placed. Distances are cached per address for 7 days, so
 * that second lookup normally costs no API call.
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

class DTSC_Delivery_Pricing {

    /** Session key holding the latest server-calculated quote. */
    const SESSION_KEY = 'dtsc_delivery_quote';

    /** Bump to invalidate every cached distance. */
    const CACHE_VERSION = 1;

    /** How long a measured distance is cached for an address. */
    const CACHE_TTL = WEEK_IN_SECONDS;

    /** Public quote endpoint: max uncached Google lookups per IP per window. */
    const RATE_LIMIT_MAX    = 40;
    const RATE_LIMIT_WINDOW = 600; // 10 minutes

    const DEFAULT_RATE_PER_KM = 30;
    const DEFAULT_MAX_KM      = 25;
    const DEFAULT_ORIGIN      = "Melinda's Kitchen, Faerie Glen, Pretoria, South Africa";

    public function __construct() {
        // Customer-facing quote.
        add_action( 'wp_ajax_dtsc_get_quote', array( $this, 'ajax_quote' ) );
        add_action( 'wp_ajax_nopriv_dtsc_get_quote', array( $this, 'ajax_quote' ) );

        // Admin "test an address" tool on the settings page.
        add_action( 'wp_ajax_dtsc_admin_test_delivery', array( $this, 'ajax_admin_test' ) );

        // Re-price from the submitted address when the order is placed. Runs
        // before WC_Checkout::update_session() recalculates the cart totals,
        // so the Delivery fee on the order always matches the final address.
        add_action( 'woocommerce_checkout_process', array( $this, 'reprice_on_checkout' ), 5 );
        add_action( 'woocommerce_after_checkout_validation', array( $this, 'validate_checkout' ), 20, 2 );
    }

    /* ═══════════════════════════════════════════════════════
     * SETTINGS
     * ═══════════════════════════════════════════════════════ */

    /**
     * All pricing settings, with defaults applied and values clamped.
     */
    public static function settings() {
        $rate    = (float) get_option( 'dtsc_delivery_rate_per_km', self::DEFAULT_RATE_PER_KM );
        $max_km  = (float) get_option( 'dtsc_delivery_max_km', self::DEFAULT_MAX_KM );
        $min_fee = (float) get_option( 'dtsc_delivery_min_fee', 0 );
        $mode    = get_option( 'dtsc_delivery_radius_mode', 'road' );
        $origin  = trim( (string) get_option( 'dtsc_bakery_address', '' ) );

        $server_key = trim( (string) get_option( 'dtsc_server_api_key', '' ) );
        $public_key = trim( (string) get_option( 'dtsc_google_api_key', '' ) );

        return array(
            'rate_per_km' => $rate > 0 ? $rate : self::DEFAULT_RATE_PER_KM,
            'max_km'      => $max_km > 0 ? $max_km : self::DEFAULT_MAX_KM,
            'min_fee'     => max( 0, $min_fee ),
            'radius_mode' => ( 'straight' === $mode ) ? 'straight' : 'road',
            'origin'      => $origin !== '' ? $origin : self::DEFAULT_ORIGIN,
            'origin_ll'   => self::parse_coordinates( get_option( 'dtsc_store_coordinates', '' ) ),
            'api_key'     => $server_key !== '' ? $server_key : $public_key,
        );
    }

    /**
     * Parse "lat, lng" into array( lat, lng ), or null if not valid.
     */
    public static function parse_coordinates( $value ) {
        $value = trim( (string) $value );
        if ( $value === '' ) {
            return null;
        }
        if ( ! preg_match( '/^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)\s*$/', $value, $m ) ) {
            return null;
        }
        $lat = (float) $m[1];
        $lng = (float) $m[2];
        if ( $lat < -90 || $lat > 90 || $lng < -180 || $lng > 180 ) {
            return null;
        }
        return array( $lat, $lng );
    }

    /**
     * Delivery fee for a road distance, using the current settings.
     */
    public static function calculate_fee( $road_km, $settings = null ) {
        $s   = $settings ? $settings : self::settings();
        $km  = round( max( 0, (float) $road_km ), 1 );
        $fee = round( $km * $s['rate_per_km'] ); // nearest rand
        if ( $s['min_fee'] > 0 && $fee < $s['min_fee'] ) {
            $fee = $s['min_fee'];
        }
        return (float) $fee;
    }

    /* ═══════════════════════════════════════════════════════
     * SESSION HELPERS (read by the cart-fee hook and the order summary)
     * ═══════════════════════════════════════════════════════ */

    public static function get_session_quote() {
        if ( ! function_exists( 'WC' ) || ! WC()->session ) {
            return null;
        }
        $q = WC()->session->get( self::SESSION_KEY );
        return is_array( $q ) ? $q : null;
    }

    public static function set_session_quote( $quote ) {
        if ( function_exists( 'WC' ) && WC()->session ) {
            WC()->session->set( self::SESSION_KEY, is_array( $quote ) ? $quote : null );
        }
    }

    /**
     * The fee to charge right now, or 0 if there is no valid in-range quote.
     */
    public static function session_fee() {
        $q = self::get_session_quote();
        if ( ! $q || empty( $q['ok'] ) ) {
            return 0.0;
        }
        return max( 0, (float) $q['fee'] );
    }

    /* ═══════════════════════════════════════════════════════
     * ADDRESS HANDLING
     * ═══════════════════════════════════════════════════════ */

    /**
     * Pull a delivery address out of a request array using a field prefix
     * ('' for the quote AJAX, 'shipping_' for the checkout POST).
     */
    public static function address_from_request( $src, $prefix = '' ) {
        $get = function ( $key ) use ( $src, $prefix ) {
            return isset( $src[ $prefix . $key ] ) ? sanitize_text_field( wp_unslash( $src[ $prefix . $key ] ) ) : '';
        };
        return array(
            'address_1' => $get( 'address_1' ),
            'city'      => $get( 'city' ),
            'state'     => $get( 'state' ),
            'postcode'  => $get( 'postcode' ),
            'country'   => strtoupper( $get( 'country' ) ? $get( 'country' ) : 'ZA' ),
        );
    }

    /**
     * Build the destination string sent to Google. Unit / complex (address_2)
     * is left out on purpose: it rarely helps geocoding and often confuses it.
     */
    public static function destination_string( $addr ) {
        $state = $addr['state'];
        if ( $state !== '' && function_exists( 'WC' ) && WC()->countries ) {
            $states = WC()->countries->get_states( $addr['country'] );
            if ( is_array( $states ) && isset( $states[ $state ] ) ) {
                $state = $states[ $state ];
            }
        }
        $country_name = 'South Africa';
        if ( $addr['country'] !== 'ZA' && function_exists( 'WC' ) && WC()->countries ) {
            $countries    = WC()->countries->get_countries();
            $country_name = isset( $countries[ $addr['country'] ] ) ? $countries[ $addr['country'] ] : $addr['country'];
        }
        $parts = array_filter( array( $addr['address_1'], $addr['city'], $state, $addr['postcode'], $country_name ), 'strlen' );
        return html_entity_decode( implode( ', ', $parts ), ENT_QUOTES, 'UTF-8' );
    }

    /**
     * Normalised signature of an address, used to tell whether the address
     * on the order is the one that was quoted.
     */
    public static function address_signature( $addr ) {
        $norm = function ( $v ) {
            return preg_replace( '/\s+/', ' ', strtolower( trim( (string) $v ) ) );
        };
        return md5( $norm( $addr['address_1'] ) . '|' . $norm( $addr['city'] ) . '|' . $norm( $addr['postcode'] ) . '|' . $norm( $addr['country'] ) );
    }

    /* ═══════════════════════════════════════════════════════
     * QUOTE
     * ═══════════════════════════════════════════════════════ */

    /**
     * Price delivery to an address.
     *
     * @param array $addr        Output of address_from_request().
     * @param array $opts        'rate_limit' (bool) throttle uncached lookups per IP;
     *                           'fresh' (bool) skip the distance cache.
     * @return array Always an array. 'ok' => true only when deliverable.
     *               'code' is one of: ok | out_of_range | incomplete | not_configured |
     *               rate_limited | lookup_failed.
     */
    public static function quote( $addr, $opts = array() ) {
        $opts = wp_parse_args( $opts, array( 'rate_limit' => false, 'fresh' => false ) );
        $s    = self::settings();

        $base = array(
            'ok'          => false,
            'code'        => '',
            'message'     => '',
            'detail'      => '',
            'signature'   => self::address_signature( $addr ),
            'destination' => self::destination_string( $addr ),
            'rate_per_km' => $s['rate_per_km'],
            'max_km'      => $s['max_km'],
            'min_fee'     => $s['min_fee'],
            'radius_mode' => $s['radius_mode'],
            'distance_km' => null,
            'straight_km' => null,
            'duration_s'  => null,
            'fee'         => 0.0,
            'source'      => '',
            'timestamp'   => time(),
        );

        if ( $addr['address_1'] === '' || $addr['city'] === '' || $addr['postcode'] === '' ) {
            $base['code']    = 'incomplete';
            $base['message'] = __( 'Please enter your street address, city and postal code to calculate the delivery fee.', 'delicate-two-step-checkout' );
            return $base;
        }

        if ( $s['api_key'] === '' ) {
            $base['code']    = 'not_configured';
            $base['message'] = __( 'We could not calculate a delivery fee right now. Please choose collection, or contact us to arrange delivery.', 'delicate-two-step-checkout' );
            $base['detail']  = 'No Google API key is set in the plugin settings.';
            dtsc_log( 'delivery.not_configured', $base['detail'], 'error' );
            return $base;
        }

        $measure = self::measure( $s, $base['destination'], $opts );

        if ( is_wp_error( $measure ) ) {
            $code            = $measure->get_error_code();
            $base['code']    = ( 'rate_limited' === $code ) ? 'rate_limited' : 'lookup_failed';
            $base['detail']  = $measure->get_error_message();
            $base['message'] = ( 'rate_limited' === $code )
                ? __( 'Too many address lookups. Please wait a few minutes and try again.', 'delicate-two-step-checkout' )
                : __( 'We could not find that address to calculate the delivery fee. Please check it, or choose collection.', 'delicate-two-step-checkout' );
            dtsc_log( 'delivery.lookup_failed', sprintf( '"%s": %s', $base['destination'], $base['detail'] ), 'warning' );
            return $base;
        }

        $road_km     = round( $measure['road_m'] / 1000, 1 );
        $straight_km = ( null !== $measure['straight_m'] ) ? round( $measure['straight_m'] / 1000, 1 ) : null;

        $base['distance_km'] = $road_km;
        $base['straight_km'] = $straight_km;
        $base['duration_s']  = $measure['duration_s'];
        $base['source']      = $measure['source'];

        // Radius check. Straight-line needs coordinates, which only the
        // Routes API returns; if they're missing, the road distance is used
        // (it is never shorter than the straight line, so this can only
        // err on the side of not delivering).
        $check_km = $road_km;
        if ( 'straight' === $s['radius_mode'] && null !== $straight_km ) {
            $check_km = $straight_km;
        }

        if ( $check_km > $s['max_km'] ) {
            $base['code']    = 'out_of_range';
            // Customer-facing: the radius only. The address's distance stays internal.
            $base['message'] = sprintf(
                /* translators: %s: max km */
                __( 'Sorry, we only deliver within %s km of our kitchen.', 'delicate-two-step-checkout' ),
                self::fmt_km( $s['max_km'] )
            );
            return $base;
        }

        $base['ok']      = true;
        $base['code']    = 'ok';
        $base['fee']     = self::calculate_fee( $road_km, $s );
        $base['message'] = __( 'Delivery available', 'delicate-two-step-checkout' );
        return $base;
    }

    /**
     * Get the distance from the store to a destination: from cache, then
     * Routes API, then legacy Distance Matrix.
     *
     * @return array|WP_Error { road_m, duration_s, straight_m|null, source }
     */
    private static function measure( $s, $destination, $opts ) {
        $cache_key = 'dtsc_dist_' . md5( wp_json_encode( array(
            self::CACHE_VERSION,
            $s['origin'],
            $s['origin_ll'],
            strtolower( $destination ),
        ) ) );

        if ( empty( $opts['fresh'] ) ) {
            $cached = get_transient( $cache_key );
            if ( is_array( $cached ) && isset( $cached['road_m'] ) ) {
                $cached['source'] = $cached['source'] . ' (cached)';
                return $cached;
            }
        }

        if ( ! empty( $opts['rate_limit'] ) && ! self::rate_limit_ok() ) {
            return new WP_Error( 'rate_limited', 'Per-IP lookup limit reached.' );
        }

        $result = self::routes_api( $s, $destination );
        if ( is_wp_error( $result ) ) {
            $routes_error = $result->get_error_message();
            $result       = self::distance_matrix( $s, $destination );
            if ( is_wp_error( $result ) ) {
                return new WP_Error(
                    'lookup_failed',
                    sprintf( 'Routes API: %s | Distance Matrix: %s', $routes_error, $result->get_error_message() )
                );
            }
        }

        set_transient( $cache_key, $result, self::CACHE_TTL );
        return $result;
    }

    /**
     * Google Routes API (computeRoutes).
     */
    private static function routes_api( $s, $destination ) {
        $origin = $s['origin_ll']
            ? array( 'location' => array( 'latLng' => array( 'latitude' => $s['origin_ll'][0], 'longitude' => $s['origin_ll'][1] ) ) )
            : array( 'address' => $s['origin'] );

        $response = wp_remote_post( 'https://routes.googleapis.com/directions/v2:computeRoutes', array(
            'timeout' => 10,
            'headers' => array(
                'Content-Type'     => 'application/json',
                'X-Goog-Api-Key'   => $s['api_key'],
                'X-Goog-FieldMask' => 'routes.distanceMeters,routes.duration,routes.legs.startLocation,routes.legs.endLocation',
                // Lets a key restricted to the website's HTTP referrers work
                // from the server too.
                'Referer'          => home_url( '/' ),
            ),
            'body'    => wp_json_encode( array(
                'origin'            => $origin,
                'destination'       => array( 'address' => $destination ),
                'travelMode'        => 'DRIVE',
                'routingPreference' => 'TRAFFIC_UNAWARE',
                'regionCode'        => 'za',
                'units'             => 'METRIC',
            ) ),
        ) );

        if ( is_wp_error( $response ) ) {
            return new WP_Error( 'http', $response->get_error_message() );
        }

        $body = json_decode( wp_remote_retrieve_body( $response ), true );

        if ( isset( $body['error'] ) ) {
            return new WP_Error(
                'api',
                sprintf( '%s %s', $body['error']['status'] ?? 'ERROR', $body['error']['message'] ?? '' )
            );
        }
        if ( empty( $body['routes'][0] ) ) {
            return new WP_Error( 'no_route', 'No route found to this address.' );
        }

        $route      = $body['routes'][0];
        $road_m     = isset( $route['distanceMeters'] ) ? (int) $route['distanceMeters'] : 0;
        $duration_s = isset( $route['duration'] ) ? (int) rtrim( $route['duration'], 's' ) : null;

        $straight_m = null;
        $start      = $route['legs'][0]['startLocation']['latLng'] ?? null;
        $end        = $route['legs'][0]['endLocation']['latLng'] ?? null;
        if ( $start && $end && isset( $start['latitude'], $start['longitude'], $end['latitude'], $end['longitude'] ) ) {
            $straight_m = self::haversine_m( $start['latitude'], $start['longitude'], $end['latitude'], $end['longitude'] );
        }

        return array(
            'road_m'     => $road_m,
            'duration_s' => $duration_s,
            'straight_m' => $straight_m,
            'source'     => 'Routes API',
        );
    }

    /**
     * Google Distance Matrix API (legacy) fallback. No coordinates come back,
     * so the straight-line distance is unknown on this path.
     */
    private static function distance_matrix( $s, $destination ) {
        $origin = $s['origin_ll'] ? ( $s['origin_ll'][0] . ',' . $s['origin_ll'][1] ) : $s['origin'];

        $url = add_query_arg( array(
            'origins'      => rawurlencode( $origin ),
            'destinations' => rawurlencode( $destination ),
            'mode'         => 'driving',
            'units'        => 'metric',
            'region'       => 'za',
            'key'          => rawurlencode( $s['api_key'] ),
        ), 'https://maps.googleapis.com/maps/api/distancematrix/json' );

        $response = wp_remote_get( $url, array(
            'timeout' => 10,
            'headers' => array( 'Referer' => home_url( '/' ) ),
        ) );

        if ( is_wp_error( $response ) ) {
            return new WP_Error( 'http', $response->get_error_message() );
        }

        $body    = json_decode( wp_remote_retrieve_body( $response ), true );
        $top     = $body['status'] ?? 'UNKNOWN';
        $element = $body['rows'][0]['elements'][0] ?? array();
        $status  = $element['status'] ?? 'UNKNOWN';

        if ( 'OK' !== $top || 'OK' !== $status || ! isset( $element['distance']['value'] ) ) {
            $msg = $body['error_message'] ?? '';
            return new WP_Error( 'api', trim( sprintf( 'status=%s element=%s %s', $top, $status, $msg ) ) );
        }

        return array(
            'road_m'     => (int) $element['distance']['value'],
            'duration_s' => isset( $element['duration']['value'] ) ? (int) $element['duration']['value'] : null,
            'straight_m' => null,
            'source'     => 'Distance Matrix API',
        );
    }

    /**
     * Great-circle distance in metres.
     */
    public static function haversine_m( $lat1, $lng1, $lat2, $lng2 ) {
        $r    = 6371000;
        $dlat = deg2rad( $lat2 - $lat1 );
        $dlng = deg2rad( $lng2 - $lng1 );
        $a    = sin( $dlat / 2 ) ** 2 + cos( deg2rad( $lat1 ) ) * cos( deg2rad( $lat2 ) ) * sin( $dlng / 2 ) ** 2;
        return (int) round( $r * 2 * atan2( sqrt( $a ), sqrt( 1 - $a ) ) );
    }

    /**
     * Simple per-IP throttle on uncached lookups from the public endpoint,
     * so the API key can't be used to burn through Google quota.
     */
    private static function rate_limit_ok() {
        $ip  = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : 'unknown';
        $key = 'dtsc_rl_' . md5( $ip );
        $n   = (int) get_transient( $key );
        if ( $n >= self::RATE_LIMIT_MAX ) {
            return false;
        }
        set_transient( $key, $n + 1, self::RATE_LIMIT_WINDOW );
        return true;
    }

    public static function fmt_km( $km ) {
        $km = (float) $km;
        return ( floor( $km ) == $km ) ? number_format( $km, 0 ) : number_format( $km, 1 );
    }

    public static function fmt_duration( $seconds ) {
        if ( ! $seconds ) {
            return '';
        }
        $mins = (int) round( $seconds / 60 );
        if ( $mins < 60 ) {
            return sprintf( '%d min', max( 1, $mins ) );
        }
        return sprintf( '%d h %d min', floor( $mins / 60 ), $mins % 60 );
    }

    /**
     * Shape a quote for the browser. The rate per km, the distance and the
     * drive time are internal and are never sent to the customer.
     */
    public static function public_payload( $q ) {
        return array(
            'code'          => $q['code'],
            'message'       => $q['message'],
            'price'         => $q['fee'],
            'fee'           => $q['fee'],
            'fee_formatted' => html_entity_decode( wp_strip_all_tags( wc_price( $q['fee'] ) ), ENT_QUOTES, 'UTF-8' ),
            'max_km'        => $q['max_km'],
            'special_trip'  => class_exists( 'DTSC_Special_Trip' ) ? DTSC_Special_Trip::payload_for_quote( $q ) : null,
        );
    }

    /* ═══════════════════════════════════════════════════════
     * AJAX: customer quote
     * ═══════════════════════════════════════════════════════ */

    public function ajax_quote() {
        if ( ! check_ajax_referer( 'dtsc_quote_nonce', 'nonce', false ) ) {
            wp_send_json_error( array( 'code' => 'security', 'message' => __( 'Your session has expired. Please refresh the page.', 'delicate-two-step-checkout' ) ), 403 );
        }

        // phpcs:ignore WordPress.Security.NonceVerification.Missing -- verified above.
        $addr  = self::address_from_request( $_POST, '' );
        $quote = self::quote( $addr, array( 'rate_limit' => true ) );

        // Store every outcome: a failed quote must clear any earlier fee.
        self::set_session_quote( $quote );

        if ( $quote['ok'] ) {
            dtsc_log( 'delivery.quote', sprintf( '%s -> %.1f km, R%.2f (%s)', $quote['destination'], $quote['distance_km'], $quote['fee'], $quote['source'] ) );
            wp_send_json_success( self::public_payload( $quote ) );
        }
        wp_send_json_error( self::public_payload( $quote ) );
    }

    /* ═══════════════════════════════════════════════════════
     * AJAX: admin test tool
     * ═══════════════════════════════════════════════════════ */

    public function ajax_admin_test() {
        if ( ! current_user_can( 'manage_woocommerce' ) || ! check_ajax_referer( 'dtsc_admin_test_delivery', 'nonce', false ) ) {
            wp_send_json_error( array( 'message' => 'Not allowed.' ), 403 );
        }
        $raw = isset( $_POST['address'] ) ? sanitize_text_field( wp_unslash( $_POST['address'] ) ) : '';
        if ( $raw === '' ) {
            wp_send_json_error( array( 'message' => 'Enter an address to test.' ) );
        }

        // The test tool takes one free-text address and always does a live
        // lookup (no cache) so it shows which Google API actually answered.
        $s = self::settings();
        if ( $s['api_key'] === '' ) {
            wp_send_json_error( array( 'message' => 'No Google API key is set. Add it under Google Places Autocomplete (or Server API key) and save first.' ) );
        }

        $dest    = ( stripos( $raw, 'south africa' ) === false ) ? $raw . ', South Africa' : $raw;
        $measure = self::measure( $s, $dest, array( 'fresh' => true ) );
        if ( is_wp_error( $measure ) ) {
            wp_send_json_error( array( 'message' => 'Lookup failed. ' . $measure->get_error_message() ) );
        }

        $road_km     = round( $measure['road_m'] / 1000, 1 );
        $straight_km = ( null !== $measure['straight_m'] ) ? round( $measure['straight_m'] / 1000, 1 ) : null;
        $check_km    = ( 'straight' === $s['radius_mode'] && null !== $straight_km ) ? $straight_km : $road_km;
        $in_range    = $check_km <= $s['max_km'];

        wp_send_json_success( array(
            'source'      => $measure['source'],
            'origin'      => $s['origin_ll'] ? implode( ', ', $s['origin_ll'] ) : $s['origin'],
            'destination' => $dest,
            'road_km'     => self::fmt_km( $road_km ),
            'straight_km' => null !== $straight_km ? self::fmt_km( $straight_km ) : 'n/a (needs Routes API)',
            'duration'    => self::fmt_duration( $measure['duration_s'] ),
            'radius_mode' => $s['radius_mode'],
            'max_km'      => self::fmt_km( $s['max_km'] ),
            'in_range'    => $in_range,
            'fee'         => $in_range ? html_entity_decode( wp_strip_all_tags( wc_price( self::calculate_fee( $road_km, $s ) ) ), ENT_QUOTES, 'UTF-8' ) : '-',
        ) );
    }

    /* ═══════════════════════════════════════════════════════
     * CHECKOUT: re-price and validate
     * ═══════════════════════════════════════════════════════ */

    /**
     * Is the order being submitted a delivery order?
     */
    private static function posted_is_delivery() {
        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $m = isset( $_POST['dtsc_delivery_method'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_delivery_method'] ) ) : 'delivery';
        return ! in_array( $m, array( 'collect', 'collection' ), true );
    }

    /**
     * On order submit, price the address that is actually on the order.
     * Reuses the session quote when the address hasn't changed; otherwise
     * looks it up again (normally a cache hit).
     */
    public function reprice_on_checkout() {
        if ( ! self::posted_is_delivery() ) {
            self::set_session_quote( null );
            return;
        }
        // phpcs:ignore WordPress.Security.NonceVerification.Missing
        $addr  = self::address_from_request( $_POST, 'shipping_' );
        $sig   = self::address_signature( $addr );
        $prior = self::get_session_quote();

        $s = self::settings();
        $still_valid = $prior
            && ! empty( $prior['ok'] )
            && $prior['signature'] === $sig
            && (float) $prior['rate_per_km'] === (float) $s['rate_per_km']
            && (float) $prior['max_km'] === (float) $s['max_km']
            && (float) $prior['min_fee'] === (float) $s['min_fee']
            && $prior['radius_mode'] === $s['radius_mode']
            && ( time() - (int) $prior['timestamp'] ) < HOUR_IN_SECONDS;

        if ( ! $still_valid ) {
            self::set_session_quote( self::quote( $addr ) );
        }
    }

    /**
     * Block a delivery order with no valid, in-range fee.
     */
    public function validate_checkout( $data, $errors ) {
        if ( ! self::posted_is_delivery() ) {
            return;
        }
        $q = self::get_session_quote();
        if ( $q && ! empty( $q['ok'] ) ) {
            return;
        }
        // Outside the radius but the customer asked for a special trip quote:
        // the order goes through with no delivery fee, for the bakery to approve.
        if ( class_exists( 'DTSC_Special_Trip' ) && DTSC_Special_Trip::posted_request() && DTSC_Special_Trip::quote_allows_request( $q ) ) {
            return;
        }
        $msg = ( $q && ! empty( $q['message'] ) )
            ? $q['message']
            : __( 'We could not calculate a delivery fee for this address. Please check it, or choose collection.', 'delicate-two-step-checkout' );
        $errors->add( 'dtsc_delivery_fee', $msg );
    }
}
