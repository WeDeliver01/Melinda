<?php
/**
 * Reports, and optionally closes, the legacy orders sitting at On hold.
 *
 * Background: about 796 orders from December 2024 onwards are On hold. They
 * were placed before the payment gateway was added, when customers paid by
 * EFT or in store and the checkout parked bank-transfer orders at On hold
 * "awaiting payment confirmation". Payment was handled outside WooCommerce,
 * so nobody moved them on. They are not a gateway callback failure.
 *
 * Usage, from the WordPress root as the site user:
 *   wp eval-file ~/melinda-ops/scripts/legacy-on-hold.php                                   # report
 *   wp eval-file ~/melinda-ops/scripts/legacy-on-hold.php before=2026-08-01                 # report up to a date
 *   wp eval-file ~/melinda-ops/scripts/legacy-on-hold.php before=2026-08-01 status=completed apply
 *
 * status is required with apply and must be "completed" or "cancelled":
 *   completed  counts them as sales in reports. Right if they were paid.
 *   cancelled  removes them from sales. Right if many were never paid.
 * Choose with Melinda's books in mind; try it on staging first.
 *
 * While it runs, no customer or admin emails are sent, no webhooks fire, and
 * cancelling does not put stock back (it was used years ago). Each order gets
 * a note saying why its status changed.
 *
 * @package MK_Core
 */

defined( 'ABSPATH' ) || die( 'Run via wp eval-file.' );

$apply  = false;
$opts   = array();
foreach ( (array) ( $args ?? array() ) as $a ) {
	if ( 'apply' === $a ) {
		$apply = true;
	} elseif ( str_contains( $a, '=' ) ) {
		list( $k, $v ) = explode( '=', $a, 2 );
		$opts[ $k ]    = $v;
	}
}

$before = $opts['before'] ?? '';
$status = $opts['status'] ?? '';

if ( '' !== $before && ! preg_match( '/^\d{4}-\d{2}-\d{2}$/', $before ) ) {
	WP_CLI::error( 'before= must be a date, YYYY-MM-DD.' );
}
if ( $apply ) {
	if ( '' === $before ) {
		WP_CLI::error( 'apply needs before=YYYY-MM-DD: the date the payment gateway went live. Orders on or after it are left alone.' );
	}
	if ( ! in_array( $status, array( 'completed', 'cancelled' ), true ) ) {
		WP_CLI::error( 'apply needs status=completed or status=cancelled.' );
	}
}

$query = array(
	'status'  => array( 'wc-on-hold' ),
	'limit'   => -1,
	'orderby' => 'date',
	'order'   => 'ASC',
);
if ( '' !== $before ) {
	$query['date_created'] = '<' . $before;
}
$orders = wc_get_orders( $query );

WP_CLI::log( $apply ? "APPLYING: on-hold orders before $before become $status" : 'REPORT ONLY' );
WP_CLI::log( '' );
WP_CLI::log( sprintf( '%d on-hold order(s)%s', count( $orders ), $before ? " created before $before" : '' ) );

if ( ! $orders ) {
	return;
}

$by_month  = array();
$by_method = array();
$total     = 0.0;
foreach ( $orders as $order ) {
	$month                = $order->get_date_created() ? $order->get_date_created()->date( 'Y-m' ) : 'unknown';
	$method               = $order->get_payment_method_title() ?: ( $order->get_payment_method() ?: 'none' );
	$by_month[ $month ]   = ( $by_month[ $month ] ?? 0 ) + 1;
	$by_method[ $method ] = ( $by_method[ $method ] ?? 0 ) + 1;
	$total               += (float) $order->get_total();
}

$first = reset( $orders );
$last  = end( $orders );
WP_CLI::log( sprintf( 'Oldest #%d on %s, newest #%d on %s', $first->get_id(), $first->get_date_created()->date( 'Y-m-d' ), $last->get_id(), $last->get_date_created()->date( 'Y-m-d' ) ) );
WP_CLI::log( sprintf( 'Order value: R%s', number_format( $total, 2, '.', ' ' ) ) );
WP_CLI::log( '' );
WP_CLI::log( 'By payment method:' );
arsort( $by_method );
foreach ( $by_method as $m => $n ) {
	WP_CLI::log( sprintf( '  %-30s %d', $m, $n ) );
}
WP_CLI::log( '' );
WP_CLI::log( 'By month:' );
foreach ( $by_month as $m => $n ) {
	WP_CLI::log( sprintf( '  %s  %d', $m, $n ) );
}

if ( ! $apply ) {
	WP_CLI::log( '' );
	WP_CLI::log( 'The newest order above shows roughly when the gateway went live. Re-run with before=<that date> status=completed|cancelled apply.' );
	return;
}

// Silence everything a status change normally triggers.
foreach ( WC()->mailer()->get_emails() as $email ) {
	add_filter( 'woocommerce_email_enabled_' . $email->id, '__return_false', 999 );
}
add_filter( 'woocommerce_webhook_should_deliver', '__return_false', 999 );
remove_action( 'woocommerce_order_status_cancelled', 'wc_maybe_increase_stock_levels' );
remove_action( 'woocommerce_order_status_pending', 'wc_maybe_increase_stock_levels' );

$note = 'completed' === $status
	? 'Closed in bulk: placed before the online payment gateway was added. Payment was handled outside WooCommerce.'
	: 'Cancelled in bulk: placed before the online payment gateway was added and never confirmed as paid in WooCommerce. Stock not restored.';

$done = 0;
foreach ( $orders as $order ) {
	$order->update_status( $status, $note );
	$done++;
	if ( 0 === $done % 100 ) {
		WP_CLI::log( "  $done..." );
	}
}

wp_cache_flush();
WP_CLI::success( "$done order(s) moved to $status. No emails or webhooks were sent." );
