<?php
/**
 * Collection and delivery: the date picker, delivery-only products, and the
 * settings Melinda edits herself.
 *
 * Two modes, chosen once at boot:
 *
 *   1. Melinda's Kitchen Checkout plugin active (the PHP launch): that plugin
 *      owns the checkout form, the date and time picker and the delivery fee.
 *      mk-core supplies the rules to it (lead time, public holidays, closed
 *      dates) and checks the submitted date, time slot and delivery-only
 *      products on the server, because the picker only runs in the browser.
 *
 *   2. No checkout plugin (the headless storefront, roadmap Phase 3):
 *      - Checkout block and Store API: Additional Checkout Fields API.
 *      - Classic shortcode checkout: woocommerce_checkout_fields.
 *      Both write the same order meta key. Pickup is WooCommerce's native
 *      Local Pickup (configured by scripts/setup-fulfilment.php).
 *
 * The rules themselves live in Fulfilment_Rules and are the same in both modes.
 *
 * @package MK_Core
 */

namespace MK_Core;

defined( 'ABSPATH' ) || exit;

class Fulfilment {

	/** Field id for the Additional Checkout Fields API. */
	const FIELD_ID = 'mk-core/fulfilment-date';

	/** Order meta key WooCommerce uses for an "order" location additional field. */
	const META_KEY = '_wc_other/mk-core/fulfilment-date';

	/** Product meta flag: cannot be collected, must be delivered. */
	const DELIVERY_ONLY = '_mk_delivery_only';

	/** Shipping method ids that represent collection. */
	const PICKUP_METHODS = array( 'pickup_location', 'local_pickup' );

	public static function init() {
		// Settings: WooCommerce > Settings > Shipping > Collection & delivery.
		add_filter( 'woocommerce_get_sections_shipping', array( __CLASS__, 'settings_section' ) );
		add_filter( 'woocommerce_get_settings_shipping', array( __CLASS__, 'settings_fields' ), 10, 2 );

		// Delivery-only flag on the product edit screen (both modes).
		add_action( 'woocommerce_product_options_shipping_product_data', array( __CLASS__, 'product_field' ) );
		add_action( 'woocommerce_admin_process_product_object', array( __CLASS__, 'product_save' ) );

		if ( self::uses_checkout_plugin() ) {
			add_filter( 'dtsc_lead_time_days', array( __CLASS__, 'checkout_plugin_lead_days' ) );
			add_filter( 'dtsc_blocked_dates', array( __CLASS__, 'checkout_plugin_blocked_dates' ), 10, 2 );
			add_action( 'woocommerce_after_checkout_validation', array( __CLASS__, 'checkout_plugin_validate' ), 20, 2 );
			return;
		}

		// Date field.
		add_action( 'woocommerce_init', array( __CLASS__, 'register_block_field' ) );
		add_filter( 'woocommerce_checkout_fields', array( __CLASS__, 'classic_field' ) );
		add_action( 'woocommerce_after_checkout_validation', array( __CLASS__, 'classic_validate' ), 10, 2 );
		add_action( 'woocommerce_checkout_create_order', array( __CLASS__, 'classic_save' ), 10, 2 );

		// Delivery-only products: hide Local Pickup.
		add_filter( 'woocommerce_package_rates', array( __CLASS__, 'hide_pickup_for_delivery_only' ), 100, 2 );

		// Phone required on the Store API too (classic is handled in Checkout).
		add_action( 'woocommerce_store_api_checkout_update_order_from_request', array( __CLASS__, 'store_api_require_phone' ), 10, 2 );
	}

	/*
	 * ------------------------------------------------------------------
	 * Rules
	 * ------------------------------------------------------------------
	 */

	/**
	 * True when Melinda's Kitchen Checkout is active. Its main file defines
	 * DTSC_VERSION when WordPress loads it, before plugins_loaded runs.
	 */
	public static function uses_checkout_plugin(): bool {
		return (bool) apply_filters( 'mk_core_use_checkout_plugin', defined( 'DTSC_VERSION' ) );
	}

	public static function rules(): Fulfilment_Rules {
		$closed = preg_split( '/[\s,]+/', (string) get_option( 'mk_closed_dates', '' ), -1, PREG_SPLIT_NO_EMPTY );
		if ( self::uses_checkout_plugin() ) {
			// Dates closed in the checkout plugin's own settings count too.
			$closed = array_merge( $closed, preg_split( '/[\s,]+/', (string) get_option( 'dtsc_blocked_dates', '' ), -1, PREG_SPLIT_NO_EMPTY ) );
		}
		return new Fulfilment_Rules(
			(int) get_option( 'mk_lead_days', 5 ),
			(int) get_option( 'mk_window_days', 270 ),
			$closed,
			Fulfilment_Rules::DEFAULT_OPEN_DAYS,
			wp_timezone_string()
		);
	}

	private static function label_for( string $ymd ): string {
		$d = \DateTimeImmutable::createFromFormat( '!Y-m-d', $ymd, wp_timezone() );
		return $d ? wp_date( 'l j F Y', $d->getTimestamp() ) : $ymd;
	}

	private static function options(): array {
		$out = array();
		foreach ( self::rules()->available_dates() as $ymd ) {
			$out[ $ymd ] = self::label_for( $ymd );
		}
		return $out;
	}

	private static function message_for( string $reason ): string {
		switch ( $reason ) {
			case 'lead_time':
				/* translators: %d: number of days */
				return sprintf( __( 'We need at least %d days to make your order. Please choose a later date, or WhatsApp or call us for shorter notice.', 'mk-core' ), (int) get_option( 'mk_lead_days', 5 ) );
			case 'closed_day':
				return __( 'We collect and deliver Tuesday to Saturday. Please choose another day.', 'mk-core' );
			case 'public_holiday':
				return __( 'We are closed on public holidays. Please choose another day.', 'mk-core' );
			case 'fully_booked':
				return __( 'We are fully booked on that day. Please choose another day.', 'mk-core' );
			case 'too_far':
				return __( 'That date is too far ahead for online orders. Please contact us.', 'mk-core' );
			default:
				return __( 'Please choose a collection or delivery date.', 'mk-core' );
		}
	}

	/*
	 * ------------------------------------------------------------------
	 * Checkout block and Store API
	 * ------------------------------------------------------------------
	 */

	public static function register_block_field() {
		if ( ! function_exists( 'woocommerce_register_additional_checkout_field' ) ) {
			return;
		}

		$options = array();
		foreach ( self::options() as $value => $label ) {
			$options[] = array(
				'value' => $value,
				'label' => $label,
			);
		}

		woocommerce_register_additional_checkout_field(
			array(
				'id'                => self::FIELD_ID,
				'label'             => __( 'Collection or delivery date', 'mk-core' ),
				'location'          => 'order',
				'type'              => 'select',
				'required'          => true,
				'options'           => $options,
				'validate_callback' => static function ( $value ) {
					$reason = self::rules()->reason_unavailable( (string) $value );
					return null === $reason ? null : new \WP_Error( 'mk_fulfilment_date_' . $reason, self::message_for( $reason ) );
				},
			)
		);
	}

	/**
	 * @param \WC_Order        $order
	 * @param \WP_REST_Request $request
	 */
	public static function store_api_require_phone( $order, $request ) {
		if ( '' === trim( (string) $order->get_billing_phone() ) ) {
			throw new \Automattic\WooCommerce\StoreApi\Exceptions\RouteException(
				'mk_phone_required',
				esc_html__( 'Please add a mobile number. We call to confirm every order.', 'mk-core' ),
				400
			);
		}
	}

	/*
	 * ------------------------------------------------------------------
	 * Classic checkout
	 * ------------------------------------------------------------------
	 */

	public static function classic_field( $fields ) {
		$fields['order']['mk_fulfilment_date'] = array(
			'type'     => 'select',
			'label'    => __( 'Collection or delivery date', 'mk-core' ),
			'required' => true,
			'options'  => array( '' => __( 'Choose a date', 'mk-core' ) ) + self::options(),
			'priority' => 5,
		);
		return $fields;
	}

	public static function classic_validate( $data, $errors ) {
		// Only validate when our field was actually rendered (a custom checkout
		// that drops it should not become impossible to submit).
		if ( ! isset( $_POST['mk_fulfilment_date'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Missing -- WooCommerce verifies the checkout nonce.
			return;
		}
		$value  = sanitize_text_field( wp_unslash( $_POST['mk_fulfilment_date'] ) ); // phpcs:ignore WordPress.Security.NonceVerification.Missing
		$reason = self::rules()->reason_unavailable( $value );
		if ( null !== $reason ) {
			$errors->add( 'mk_fulfilment_date', self::message_for( '' === $value ? 'invalid' : $reason ) );
		}
	}

	public static function classic_save( $order, $data ) {
		if ( ! empty( $data['mk_fulfilment_date'] ) ) {
			$order->update_meta_data( self::META_KEY, sanitize_text_field( $data['mk_fulfilment_date'] ) );
		}
	}

	/*
	 * ------------------------------------------------------------------
	 * Melinda's Kitchen Checkout plugin
	 * ------------------------------------------------------------------
	 */

	public static function checkout_plugin_lead_days( $days ) {
		return (int) get_option( 'mk_lead_days', $days );
	}

	/**
	 * Add public holidays and mk-core closed dates to the picker's blocked dates.
	 *
	 * @param string[] $dates Y-m-d dates the checkout plugin already blocks.
	 * @param int      $days  How far ahead the picker allows.
	 */
	public static function checkout_plugin_blocked_dates( $dates, $days = 90 ) {
		return array_merge( (array) $dates, self::rules()->blocked_dates( max( 1, (int) $days ) ) );
	}

	/**
	 * Server-side check of what the picker submitted. The picker enforces the
	 * same rules in the browser, so a customer only sees these when the
	 * browser check was bypassed or the page was open across midnight.
	 *
	 * @param array     $data
	 * @param \WP_Error $errors
	 */
	public static function checkout_plugin_validate( $data, $errors ) {
		// phpcs:disable WordPress.Security.NonceVerification.Missing -- WooCommerce verifies the checkout nonce.
		if ( ! isset( $_POST['dtsc_delivery_method'] ) ) {
			return; // Not the checkout plugin's form.
		}
		$method = sanitize_text_field( wp_unslash( $_POST['dtsc_delivery_method'] ) );
		$date   = isset( $_POST['dtsc_delivery_date'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_delivery_date'] ) ) : '';
		$time   = isset( $_POST['dtsc_delivery_time'] ) ? sanitize_text_field( wp_unslash( $_POST['dtsc_delivery_time'] ) ) : '';
		// phpcs:enable

		$collect = in_array( $method, array( 'collect', 'collection' ), true );

		if ( $collect ) {
			$name = self::delivery_only_item_in_cart();
			if ( null !== $name ) {
				$errors->add(
					'mk_delivery_only',
					/* translators: %s: product name */
					sprintf( __( '%s is delivered by us and cannot be collected. Please choose delivery.', 'mk-core' ), $name )
				);
			}
		}

		$reason = '' === $date ? 'invalid' : self::rules()->reason_unavailable( $date );
		if ( null !== $reason ) {
			$errors->add( 'mk_fulfilment_date', self::message_for( $reason ) );
			return;
		}

		if ( class_exists( 'DTSC_Frontend_Checkout' ) && method_exists( 'DTSC_Frontend_Checkout', 'slots_by_day' ) ) {
			$weekday = (int) \DateTimeImmutable::createFromFormat( '!Y-m-d', $date, wp_timezone() )->format( 'w' );
			$slots   = \DTSC_Frontend_Checkout::slots_by_day( $collect )[ $weekday ] ?? array();
			if ( ! Fulfilment_Rules::slot_allowed( $slots, $time ) ) {
				$errors->add( 'mk_fulfilment_time', __( 'Please choose one of the time slots shown for that day.', 'mk-core' ) );
			}
		}
	}

	/** Name of the first delivery-only product in the cart, or null. */
	private static function delivery_only_item_in_cart(): ?string {
		if ( ! function_exists( 'WC' ) || ! WC()->cart ) {
			return null;
		}
		foreach ( WC()->cart->get_cart() as $item ) {
			$product = $item['data'] ?? null;
			if ( self::is_delivery_only( $product ) ) {
				return $product->get_name();
			}
		}
		return null;
	}

	/*
	 * ------------------------------------------------------------------
	 * Delivery-only products
	 * ------------------------------------------------------------------
	 */

	public static function product_field() {
		woocommerce_wp_checkbox(
			array(
				'id'          => self::DELIVERY_ONLY,
				'label'       => __( 'Delivery only', 'mk-core' ),
				'description' => __( 'Customers cannot choose collection when this product is in the cart. Used for wedding cakes, which Melinda\'s Kitchen always delivers.', 'mk-core' ),
			)
		);
	}

	/**
	 * @param \WC_Product $product
	 */
	public static function product_save( $product ) {
		// Nonce and capability are checked by WooCommerce before this action.
		$product->update_meta_data( self::DELIVERY_ONLY, isset( $_POST[ self::DELIVERY_ONLY ] ) ? 'yes' : 'no' ); // phpcs:ignore WordPress.Security.NonceVerification.Missing
	}

	public static function is_delivery_only( $product ): bool {
		if ( ! $product instanceof \WC_Product ) {
			return false;
		}
		$id = $product->get_parent_id() ?: $product->get_id();
		return 'yes' === get_post_meta( $id, self::DELIVERY_ONLY, true );
	}

	public static function hide_pickup_for_delivery_only( $rates, $package ) {
		foreach ( (array) ( $package['contents'] ?? array() ) as $item ) {
			if ( self::is_delivery_only( $item['data'] ?? null ) ) {
				foreach ( $rates as $id => $rate ) {
					if ( in_array( $rate->get_method_id(), self::PICKUP_METHODS, true ) ) {
						unset( $rates[ $id ] );
					}
				}
				break;
			}
		}
		return $rates;
	}

	/*
	 * ------------------------------------------------------------------
	 * Settings
	 * ------------------------------------------------------------------
	 */

	public static function settings_section( $sections ) {
		$sections['mk_fulfilment'] = __( 'Collection & delivery', 'mk-core' );
		return $sections;
	}

	public static function settings_fields( $settings, $section ) {
		if ( 'mk_fulfilment' !== $section ) {
			return $settings;
		}
		return array(
			array(
				'title' => __( 'Collection & delivery dates', 'mk-core' ),
				'type'  => 'title',
				'desc'  => self::uses_checkout_plugin()
					? __( 'These rules apply to the date picker in Melinda\'s Kitchen Checkout and are checked again when an order is placed. South African public holidays are closed automatically. Time slots and the 90-day booking window are set in that plugin; closed dates can be added here or in its own settings.', 'mk-core' )
					: __( 'Customers choose a date at checkout. Tuesday to Saturday only. South African public holidays are closed automatically.', 'mk-core' ),
				'id'    => 'mk_fulfilment',
			),
			array(
				'title'             => __( 'Lead time (days)', 'mk-core' ),
				'id'                => 'mk_lead_days',
				'type'              => 'number',
				'default'           => 5,
				'custom_attributes' => array( 'min' => 0, 'max' => 60 ),
			),
			array(
				'title'             => __( 'Furthest date customers can choose (days ahead)', 'mk-core' ),
				'id'                => 'mk_window_days',
				'type'              => 'number',
				'default'           => 270,
				'custom_attributes' => array( 'min' => 7, 'max' => 400 ),
			),
			array(
				'title'       => __( 'Fully booked or closed dates', 'mk-core' ),
				'id'          => 'mk_closed_dates',
				'type'        => 'textarea',
				'default'     => '',
				'desc'        => __( 'One date per line, as YYYY-MM-DD. These dates disappear from checkout.', 'mk-core' ),
				'desc_tip'    => false,
				'css'         => 'min-height:120px;font-family:monospace',
				'placeholder' => "2026-12-24\n2027-01-02",
			),
			array(
				'type' => 'sectionend',
				'id'   => 'mk_fulfilment',
			),
		);
	}
}
