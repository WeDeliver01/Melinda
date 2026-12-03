<?php
/**
 * Configures collection and delivery on a site running mk-core 1.2+.
 *
 * With Melinda's Kitchen Checkout active (the PHP launch), that plugin owns
 * the checkout. This script then:
 *   1. Sets the collection address the plugin emails to collection customers
 *      (the checkout itself only shows "Faerie Glen, Pretoria").
 *   2. Flags wedding cakes as delivery only (see 3 below).
 *   3. Sets the date rule defaults.
 *
 * Without the checkout plugin (the headless build, roadmap Phase 3), it also
 * sets up WooCommerce's native Local Pickup with the studio as the single
 * location, and makes the phone field required on the Checkout block.
 *
 * Delivery only: the FAQ says "All wedding cakes are delivered by Melinda's
 * Kitchen." Sample boxes and the Macaron Tower are left collectable: samples
 * are not cakes for the wedding itself, and the tower was not confirmed as
 * delivery only. Melinda can change any product's flag in Product data >
 * Shipping.
 *
 * Date rules (5 days lead time, 270-day window) are only set if not already
 * set, so her edits are never overwritten.
 *
 * Usage, from the WordPress root as the site user:
 *   wp eval-file ~/melinda-ops/scripts/setup-fulfilment.php                       # report
 *   wp eval-file ~/melinda-ops/scripts/setup-fulfilment.php apply address="<street>"
 *
 * The street address is passed in rather than committed: the studio is
 * Melinda's home. Faerie Glen, Pretoria, 0081 are filled in.
 *
 * @package MK_Core
 */

defined( 'ABSPATH' ) || die( 'Run via wp eval-file.' );

$apply = false;
$opts  = array();
foreach ( (array) ( $args ?? array() ) as $a ) {
	if ( 'apply' === $a ) {
		$apply = true;
	} elseif ( str_contains( $a, '=' ) ) {
		list( $k, $v ) = explode( '=', $a, 2 );
		$opts[ $k ]    = $v;
	}
}

if ( ! class_exists( '\MK_Core\Fulfilment' ) || ! method_exists( '\MK_Core\Fulfilment', 'uses_checkout_plugin' ) ) {
	WP_CLI::error( 'mk-core 1.2+ is not active. Run scripts/deploy.sh first.' );
}

$checkout_plugin = \MK_Core\Fulfilment::uses_checkout_plugin();
$street          = isset( $opts['address'] ) ? sanitize_text_field( $opts['address'] ) : '';

WP_CLI::log( $apply ? 'APPLYING' : 'REPORT ONLY (add "apply" to make changes)' );
WP_CLI::log( 'Checkout: ' . ( $checkout_plugin ? "Melinda's Kitchen Checkout " . DTSC_VERSION : 'WooCommerce checkout (no checkout plugin)' ) );

if ( $checkout_plugin ) {
	/*
	 * 1. Collection address, sent in the order email only.
	 */
	WP_CLI::log( '' );
	WP_CLI::log( '1. Collection address (email only)' );
	$current = trim( (string) get_option( 'dtsc_collection_address', '' ) );
	WP_CLI::log( '   currently: ' . ( '' === $current ? 'not set (emails say the address will follow)' : str_replace( "\n", ' / ', $current ) ) );
	if ( $apply ) {
		if ( '' !== $current ) {
			WP_CLI::log( '   already set, left alone. Change it in WooCommerce > Melinda\'s Kitchen Checkout.' );
		} elseif ( '' === $street ) {
			WP_CLI::warning( '   No address="..." given. Skipping.' );
		} else {
			update_option( 'dtsc_collection_address', $street . "\nFaerie Glen, Pretoria, 0081" );
			WP_CLI::log( '   set' );
		}
	}
} else {
	/*
	 * 1. Local Pickup (blocks).
	 */
	WP_CLI::log( '' );
	WP_CLI::log( '1. Local Pickup' );

	$pickup_settings = get_option( 'woocommerce_pickup_location_settings', array() );
	$locations       = get_option( 'pickup_location_pickup_locations', array() );

	WP_CLI::log( '   currently: ' . ( 'yes' === ( $pickup_settings['enabled'] ?? 'no' ) ? 'enabled' : 'disabled' ) . ', ' . count( (array) $locations ) . ' location(s)' );

	if ( $apply ) {
		if ( '' === $street && ! $locations ) {
			WP_CLI::warning( '   No address="..." given and no location exists. Skipping pickup setup.' );
		} else {
			update_option(
				'woocommerce_pickup_location_settings',
				array_merge(
					(array) $pickup_settings,
					array(
						'enabled'    => 'yes',
						'title'      => __( 'Collect from our studio', 'mk-core' ),
						'tax_status' => 'none',
						'cost'       => '',
					)
				)
			);

			if ( '' !== $street ) {
				$studio = array(
					'name'    => "Melinda's Kitchen studio",
					'address' => array(
						'address_1' => $street,
						'city'      => 'Pretoria',
						'state'     => 'GP',
						'postcode'  => '0081',
						'country'   => 'ZA',
					),
					'details' => 'Faerie Glen. Tuesday to Saturday. Your collection time is confirmed by phone.',
					'enabled' => true,
				);
				update_option( 'pickup_location_pickup_locations', array( $studio ) );
			}
			WP_CLI::log( '   enabled, studio location set' );
		}
	}

	WP_CLI::log( '' );
	WP_CLI::log( '1b. Phone field on block checkout: currently ' . get_option( 'woocommerce_checkout_phone_field', 'optional' ) );
	if ( $apply ) {
		update_option( 'woocommerce_checkout_phone_field', 'required' );
		WP_CLI::log( '   set to required' );
	}
}

/*
 * 2. Delivery-only flag on wedding cakes.
 */
WP_CLI::log( '' );
WP_CLI::log( '2. Delivery only (Wedding Cakes category, excluding sample boxes and the Macaron Tower)' );
$wedding = wc_get_products(
	array(
		'category' => array( 'wedding-cakes' ),
		'status'   => array( 'publish', 'draft', 'private' ),
		'limit'    => -1,
	)
);
if ( ! $wedding ) {
	WP_CLI::warning( '   No products in category slug "wedding-cakes". Check the slug in Products > Categories.' );
}
foreach ( $wedding as $p ) {
	$collectable = (bool) preg_match( '/sample|macaron/i', $p->get_name() );
	$want        = $collectable ? 'no' : 'yes';
	$have        = $p->get_meta( \MK_Core\Fulfilment::DELIVERY_ONLY ) ?: 'no';
	WP_CLI::log( sprintf( '   %s #%-5d %s', 'yes' === $want ? 'DELIVERY ONLY' : 'collectable  ', $p->get_id(), $p->get_name() ) );
	if ( $apply && $have !== $want ) {
		$p->update_meta_data( \MK_Core\Fulfilment::DELIVERY_ONLY, $want );
		$p->save();
	}
}

/*
 * 3. Date rule defaults.
 */
WP_CLI::log( '' );
WP_CLI::log( '3. Date rules' );
foreach ( array( 'mk_lead_days' => 5, 'mk_window_days' => 270 ) as $key => $default ) {
	$current = get_option( $key, null );
	WP_CLI::log( sprintf( '   %-15s %s', $key, null === $current ? "unset, will set $default" : "already $current, left alone" ) );
	if ( $apply && null === $current ) {
		update_option( $key, $default );
	}
}

$next = \MK_Core\Fulfilment::rules()->available_dates();
WP_CLI::log( '   next available dates: ' . implode( ', ', array_slice( $next, 0, 5 ) ) );
if ( $checkout_plugin ) {
	WP_CLI::log( '   holidays and closed dates sent to the picker (next 90 days): ' . implode( ', ', \MK_Core\Fulfilment::rules()->blocked_dates( 90 ) ) );
}

WP_CLI::log( '' );
if ( $apply ) {
	wp_cache_flush();
	WP_CLI::success( 'Done. Test: put a wedding cake in the cart and choose collection; placing the order should be refused.' );
} else {
	WP_CLI::log( 'Re-run with apply address="<street address>" to make these changes.' );
}
