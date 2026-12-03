<?php
/**
 * Applies the copy fixes in data/copy-fixes.json to the live site: page
 * content, product descriptions and product add-on labels.
 *
 * The same fixes are already applied to the files in data/, so a fresh import
 * gets them too. This script is for a site where the content was imported
 * before the fixes, and replaces only the exact phrases in the list, so any
 * other edits Melinda has made since are kept.
 *
 * Usage, from the WordPress root as the site user:
 *   wp eval-file ~/melinda-ops/scripts/apply-copy-fixes.php          # report
 *   wp eval-file ~/melinda-ops/scripts/apply-copy-fixes.php apply    # write
 *
 * Pages keep a revision of the previous text (Page > Revisions) to roll back.
 *
 * @package MK_Core
 */

defined( 'ABSPATH' ) || die( 'Run via wp eval-file.' );

$apply = in_array( 'apply', (array) ( $args ?? array() ), true );

$path = dirname( __DIR__ ) . '/data/copy-fixes.json';
if ( ! is_readable( $path ) ) {
	WP_CLI::error( "Not found: $path" );
}
$fixes = json_decode( (string) file_get_contents( $path ), true );
if ( ! is_array( $fixes ) ) {
	WP_CLI::error( 'copy-fixes.json is not valid JSON.' );
}

/**
 * WordPress may store a phrase with curly quotes, straight quotes or HTML
 * entities, depending on how it was entered. Try each form, converting the
 * replacement the same way so the stored style is kept.
 *
 * @return array<int, array{0: string, 1: string}>
 */
function mk_cf_variants( string $find, string $replace ): array {
	$maps = array(
		array(),
		array( '’' => "'", '‘' => "'", '“' => '"', '”' => '"' ),
		array( '’' => '&#8217;', '‘' => '&#8216;', '“' => '&#8220;', '”' => '&#8221;' ),
		array( '&amp;' => '&' ),
	);
	$out = array();
	foreach ( $maps as $map ) {
		$f = strtr( $find, $map );
		if ( ! isset( $out[ $f ] ) ) {
			$out[ $f ] = array( $f, strtr( $replace, $map ) );
		}
	}
	return array_values( $out );
}

/**
 * @param string $text   Text to fix.
 * @param array  $scopes Scopes to apply.
 * @param array  $notes  Collects the note of every fix applied.
 */
function mk_cf_apply( string $text, array $fixes, array $scopes, array &$notes ): string {
	foreach ( $fixes as $fix ) {
		if ( ! in_array( $fix['scope'], $scopes, true ) ) {
			continue;
		}
		if ( 'addon-exact' === $fix['scope'] ) {
			if ( $text === $fix['find'] ) {
				$text    = $fix['replace'];
				$notes[] = $fix['note'];
			}
			continue;
		}
		foreach ( mk_cf_variants( $fix['find'], $fix['replace'] ) as list( $f, $r ) ) {
			$n = substr_count( $text, $f );
			if ( $n ) {
				$text    = str_replace( $f, $r, $text );
				$notes[] = $fix['note'] . ( $n > 1 ? " (x$n)" : '' );
			}
		}
	}
	return $text;
}

/** Walk an add-ons array and fix the text fields customers see. */
function mk_cf_addons( $data, array $fixes, array &$notes ) {
	if ( is_array( $data ) ) {
		foreach ( $data as $k => $v ) {
			if ( is_string( $v ) && in_array( $k, array( 'name', 'label', 'description', 'placeholder' ), true ) ) {
				$data[ $k ] = mk_cf_apply( $v, $fixes, array( 'addon', 'addon-exact' ), $notes );
			} elseif ( is_array( $v ) ) {
				$data[ $k ] = mk_cf_addons( $v, $fixes, $notes );
			}
		}
	}
	return $data;
}

// Content is written by WP-CLI without a logged-in user; without this, kses
// would strip markup a page legitimately contains (block comments, embeds).
kses_remove_filters();

WP_CLI::log( $apply ? 'APPLYING' : 'REPORT ONLY (add "apply" to write)' );
$changed = 0;

/*
 * Pages.
 */
WP_CLI::log( '' );
WP_CLI::log( 'Pages' );
$pages = get_posts(
	array(
		'post_type'      => 'page',
		'post_status'    => array( 'publish', 'draft', 'private', 'pending', 'future' ),
		'posts_per_page' => -1,
	)
);
foreach ( $pages as $page ) {
	$notes = array();
	$new   = mk_cf_apply( $page->post_content, $fixes, array( 'content' ), $notes );
	if ( $notes ) {
		$changed++;
		WP_CLI::log( sprintf( '  #%-5d %s: %s', $page->ID, $page->post_title, implode( '; ', $notes ) ) );
		if ( $apply ) {
			wp_update_post(
				array(
					'ID'           => $page->ID,
					'post_content' => $new,
				)
			);
		}
	}
}

/*
 * Products: descriptions and add-ons.
 */
WP_CLI::log( '' );
WP_CLI::log( 'Products' );
$products = wc_get_products(
	array(
		'status' => array( 'publish', 'draft', 'private', 'pending' ),
		'type'   => array_keys( wc_get_product_types() ),
		'limit'  => -1,
	)
);
foreach ( $products as $product ) {
	$items = array( $product );
	if ( $product->is_type( 'variable' ) ) {
		foreach ( $product->get_children() as $child_id ) {
			$child = wc_get_product( $child_id );
			if ( $child ) {
				$items[] = $child;
			}
		}
	}
	foreach ( $items as $item ) {
		$notes = array();
		$desc  = mk_cf_apply( $item->get_description( 'edit' ), $fixes, array( 'content' ), $notes );
		$short = $item->is_type( 'variation' ) ? '' : mk_cf_apply( $item->get_short_description( 'edit' ), $fixes, array( 'content' ), $notes );

		$addons     = $item->is_type( 'variation' ) ? null : $item->get_meta( '_product_addons' );
		$new_addons = is_array( $addons ) ? mk_cf_addons( $addons, $fixes, $notes ) : $addons;

		if ( ! $notes ) {
			continue;
		}
		$changed++;
		WP_CLI::log( sprintf( '  #%-5d %s: %s', $item->get_id(), $item->get_name(), implode( '; ', $notes ) ) );
		if ( $apply ) {
			$item->set_description( $desc );
			if ( ! $item->is_type( 'variation' ) ) {
				$item->set_short_description( $short );
			}
			if ( is_array( $addons ) && $new_addons !== $addons ) {
				$item->update_meta_data( '_product_addons', $new_addons );
			}
			$item->save();
		}
	}
}

WP_CLI::log( '' );
if ( ! $changed ) {
	WP_CLI::success( 'Nothing to fix. Either already applied or the text has been edited since.' );
} elseif ( $apply ) {
	wp_cache_flush();
	WP_CLI::success( "$changed item(s) updated." );
} else {
	WP_CLI::log( "$changed item(s) would change. Re-run with apply to write." );
}
