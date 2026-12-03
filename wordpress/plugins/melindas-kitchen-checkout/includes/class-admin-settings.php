<?php
/**
 * Admin settings page for Melinda's Kitchen Checkout.
 */

if ( ! defined( 'ABSPATH' ) ) {
    exit;
}

class DTSC_Admin_Settings {

    public function __construct() {
        add_action( 'admin_menu', array( $this, 'add_menu_page' ) );
        add_action( 'admin_init', array( $this, 'register_settings' ) );
    }

    /**
     * Add the settings page under WooCommerce menu.
     */
    public function add_menu_page() {
        add_submenu_page(
            'woocommerce',
            "Melinda's Kitchen Checkout Settings",
            "Melinda's Kitchen Checkout",
            'manage_woocommerce',
            'dtsc-settings',
            array( $this, 'render_settings_page' )
        );
    }

    /**
     * Register all settings fields.
     */
    public function register_settings() {
        // Google Places section.
        add_settings_section(
            'dtsc_google_section',
            'Google Places Autocomplete',
            function () {
                echo '<p>Configure the Google Maps / Places API integration for address autocomplete.</p>';
            },
            'dtsc-settings'
        );

        $this->add_field( 'dtsc_google_api_key', 'Google API Key', 'text', 'dtsc_google_section', 'Google Maps Platform key. Needs Maps JavaScript API and Places API (address autocomplete) plus Routes API (delivery distance). Distance Matrix API also works as a fallback for distance.' );
        $this->add_field( 'dtsc_country_restriction', 'Country Restriction', 'text', 'dtsc_google_section', 'ISO 3166-1 alpha-2 country code (e.g. za for South Africa). Leave blank for no restriction.' );
        $this->add_field( 'dtsc_autocomplete_billing', 'Autocomplete on Billing Address', 'checkbox', 'dtsc_google_section' );
        $this->add_field( 'dtsc_autocomplete_shipping', 'Autocomplete on Shipping Address', 'checkbox', 'dtsc_google_section' );
        $this->add_field( 'dtsc_require_street_number', 'Require Street Number', 'checkbox', 'dtsc_google_section', 'Require that selected addresses include a street number.' );
        $this->add_field( 'dtsc_require_address_2', 'Require Address Line 2 (Unit/Complex)', 'checkbox', 'dtsc_google_section', 'Require customers to fill in unit/complex/apartment number (recommended for ZA).' );

        // Checkout Page section.
        add_settings_section(
            'dtsc_page_section',
            'Checkout Page',
            function () {
                echo '<p>If your checkout shortcode is on a <strong>different page</strong> than the WooCommerce Checkout page (e.g. a custom page at <code>/checkout/checkout_test/</code>), enter its URL below. This ensures the order-received redirect and all internal links point to the correct page.</p>';
            },
            'dtsc-settings'
        );
        $this->add_field( 'dtsc_custom_checkout_url', 'Custom Checkout Page URL', 'text', 'dtsc_page_section', 'Full URL of the page containing <code>[melindas_kitchen_checkout]</code>. Leave blank to use the WooCommerce default checkout page.' );

        // In-house delivery pricing.
        add_settings_section(
            'dtsc_delivery_section',
            'In-house Delivery',
            array( $this, 'render_delivery_section_intro' ),
            'dtsc-settings'
        );

        $this->add_field( 'dtsc_bakery_address', 'Store address (delivery origin)', 'text', 'dtsc_delivery_section',
            'Exact street address delivery distances are measured from. E.g. <code>12 Example Street, Faerie Glen, Pretoria, 0081</code>.' );
        $this->add_field( 'dtsc_store_coordinates', 'Store coordinates (optional)', 'text', 'dtsc_delivery_section',
            'Latitude, longitude of the store, e.g. <code>-25.7700, 28.3000</code>. When set, this is used instead of the address above (most precise). Leave blank to use the address.' );
        $this->add_field( 'dtsc_delivery_rate_per_km', 'Rate per km (R)', 'decimal', 'dtsc_delivery_section',
            'Charged per km of road distance from the store, one way. Default: 30.',
            array( 'default' => 30, 'min' => 0.01, 'step' => 0.01 ) );
        $this->add_field( 'dtsc_delivery_max_km', 'Maximum delivery radius (km)', 'decimal', 'dtsc_delivery_section',
            'Addresses further than this are not offered delivery; the customer is asked to choose collection. Default: 25.',
            array( 'default' => 25, 'min' => 0.1, 'step' => 0.1 ) );
        $this->add_field( 'dtsc_delivery_radius_mode', 'Radius measured as', 'select', 'dtsc_delivery_section',
            'Road distance uses the same km the customer is charged for. Straight line is a true radius on the map (needs the Routes API).',
            array(
                'default' => 'road',
                'options' => array(
                    'road'     => 'Road distance (driving)',
                    'straight' => 'Straight line from the store',
                ),
            ) );
        $this->add_field( 'dtsc_delivery_min_fee', 'Minimum delivery fee (R)', 'decimal', 'dtsc_delivery_section',
            'Short trips are charged at least this much. Set to 0 for no minimum. Default: 0.',
            array( 'default' => 0, 'min' => 0, 'step' => 0.01 ) );
        $this->add_field( 'dtsc_server_api_key', 'Server API key (optional)', 'text', 'dtsc_delivery_section',
            'Only needed if the Google key above is restricted in a way that blocks server requests. Leave blank to use the same key.' );

        // Special trips (outside the radius, bakery approves first).
        add_settings_section(
            'dtsc_special_trip_section',
            'Special Trips (outside the delivery radius)',
            function () {
                echo '<p>Customers outside the radius can request a special trip quote instead of only choosing collection. They pay for their order now with <strong>no delivery fee added</strong>. You then approve the trip (and set the fee) or decline it from the order screen. Approving emails the customer a separate payment link for the delivery fee.</p>';
            },
            'dtsc-settings'
        );
        $this->add_field( 'dtsc_special_trip_enabled', 'Allow special trip requests', 'checkbox', 'dtsc_special_trip_section',
            'Show "Request a special trip quote" when an address is outside the delivery radius.',
            array( 'default' => 'yes' ) );
        $this->add_field( 'dtsc_special_trip_rate_per_km', 'Estimate rate per km (R)', 'decimal', 'dtsc_special_trip_section',
            'Used only for the estimate the customer sees (road km x this rate). You confirm the actual fee when approving. Default: 30.',
            array( 'default' => 30, 'min' => 0.01, 'step' => 0.01 ) );

        // Collection: the street address is private until an order is placed.
        add_settings_section(
            'dtsc_collection_section',
            'Collection',
            function () {
                echo '<p>The checkout only shows the suburb (Faerie Glen, Pretoria). The full address below is sent in the order confirmation email for collection orders.</p>';
            },
            'dtsc-settings'
        );
        $this->add_field( 'dtsc_collection_address', 'Collection address (email only)', 'textarea', 'dtsc_collection_section',
            'Street address and any directions (gate, parking). One item per line. Leave blank to tell customers the address will follow before their collection date.' );

        // Delivery Date & Time scheduler settings are intentionally omitted:
        // the picker is permanent and its schedule (Tue–Sat, fixed slots, 5-day
        // lead time, Mon/Sun closed) is defined in code so it can't be misconfigured.

        // Closures: block individual dates for both delivery and collection.
        add_settings_section(
            'dtsc_closures_section',
            'Delivery & Collection Closures',
            function () {
                echo '<p>Block specific dates (public holidays, closures, or fully-booked days) so customers cannot choose them for delivery or collection. The trading days (Tue to Sat) and time slots are fixed in the plugin; this only closes individual dates.</p>';
            },
            'dtsc-settings'
        );
        $this->add_field(
            'dtsc_blocked_dates',
            'Blocked Dates',
            'datelist',
            'dtsc_closures_section',
            'Pick a date and click <strong>Add</strong> to close it for delivery and collection. Click the &times; on a date to reopen it.'
        );
    }

    /**
     * Helper to register a setting and add a field.
     */
    private function add_field( $id, $title, $type, $section, $description = '', $extra = array() ) {
        if ( $type === 'checkbox' ) {
            $sanitize = array( $this, 'sanitize_checkbox' );
        } elseif ( $type === 'datelist' ) {
            $sanitize = array( $this, 'sanitize_date_list' );
        } elseif ( $type === 'textarea' ) {
            $sanitize = 'sanitize_textarea_field';
        } elseif ( $type === 'decimal' ) {
            $min      = isset( $extra['min'] ) ? (float) $extra['min'] : 0;
            $default  = isset( $extra['default'] ) ? $extra['default'] : 0;
            $sanitize = function ( $value ) use ( $min, $default ) {
                $value = str_replace( array( ' ', ',' ), array( '', '.' ), (string) $value );
                if ( $value === '' || ! is_numeric( $value ) || (float) $value < $min ) {
                    add_settings_error( 'dtsc_settings_group', 'dtsc_decimal', 'One of the delivery numbers was blank or out of range and was reset to its default.', 'warning' );
                    return (string) $default;
                }
                return (string) round( (float) $value, 2 );
            };
        } elseif ( $type === 'select' ) {
            $allowed  = array_keys( isset( $extra['options'] ) ? $extra['options'] : array() );
            $default  = isset( $extra['default'] ) ? $extra['default'] : ( $allowed ? $allowed[0] : '' );
            $sanitize = function ( $value ) use ( $allowed, $default ) {
                return in_array( $value, $allowed, true ) ? $value : $default;
            };
        } elseif ( $id === 'dtsc_store_coordinates' ) {
            $sanitize = function ( $value ) {
                $value = sanitize_text_field( $value );
                if ( $value === '' ) {
                    return '';
                }
                $ll = DTSC_Delivery_Pricing::parse_coordinates( $value );
                if ( ! $ll ) {
                    add_settings_error( 'dtsc_settings_group', 'dtsc_coords', 'Store coordinates were not in "latitude, longitude" format and were cleared.', 'error' );
                    return '';
                }
                return $ll[0] . ', ' . $ll[1];
            };
        } else {
            $sanitize = 'sanitize_text_field';
        }
        register_setting( 'dtsc_settings_group', $id, array( 'sanitize_callback' => $sanitize ) );

        add_settings_field(
            $id,
            $title,
            array( $this, 'render_field' ),
            'dtsc-settings',
            $section,
            array(
                'id'          => $id,
                'type'        => $type,
                'description' => $description,
                'extra'       => $extra,
            )
        );
    }

    /**
     * Render a settings field.
     */
    public function render_field( $args ) {
        $id    = $args['id'];
        $type  = $args['type'];
        $extra = isset( $args['extra'] ) ? $args['extra'] : array();
        $value = get_option( $id, isset( $extra['default'] ) ? $extra['default'] : '' );
        $desc  = $args['description'];

        if ( $type === 'checkbox' ) {
            printf(
                '<input type="checkbox" id="%1$s" name="%1$s" value="yes" %2$s /> <label for="%1$s">Enabled</label>',
                esc_attr( $id ),
                checked( $value, 'yes', false )
            );
        } elseif ( $type === 'number' ) {
            printf(
                '<input type="number" id="%1$s" name="%1$s" value="%2$s" class="small-text" min="1" max="270" />',
                esc_attr( $id ),
                esc_attr( $value )
            );
        } elseif ( $type === 'textarea' ) {
            printf(
                '<textarea id="%1$s" name="%1$s" rows="4" class="large-text">%2$s</textarea>',
                esc_attr( $id ),
                esc_textarea( (string) $value )
            );
        } elseif ( $type === 'decimal' ) {
            printf(
                '<input type="number" id="%1$s" name="%1$s" value="%2$s" class="small-text" min="%3$s" step="%4$s" style="width:7em;" />',
                esc_attr( $id ),
                esc_attr( $value ),
                esc_attr( isset( $extra['min'] ) ? $extra['min'] : 0 ),
                esc_attr( isset( $extra['step'] ) ? $extra['step'] : 'any' )
            );
        } elseif ( $type === 'select' ) {
            echo '<select id="' . esc_attr( $id ) . '" name="' . esc_attr( $id ) . '">';
            foreach ( (array) ( isset( $extra['options'] ) ? $extra['options'] : array() ) as $opt_value => $opt_label ) {
                printf( '<option value="%1$s" %2$s>%3$s</option>', esc_attr( $opt_value ), selected( $value, $opt_value, false ), esc_html( $opt_label ) );
            }
            echo '</select>';
        } elseif ( $type === 'datelist' ) {
            $val = is_string( $value ) ? $value : '';
            ?>
            <div class="dtsc-datelist">
                <input type="hidden" id="<?php echo esc_attr( $id ); ?>" name="<?php echo esc_attr( $id ); ?>" value="<?php echo esc_attr( $val ); ?>" />
                <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;">
                    <input type="date" class="dtsc-datelist-input" />
                    <button type="button" class="button dtsc-datelist-add">Add date</button>
                </div>
                <div class="dtsc-datelist-chips" style="display:flex;flex-wrap:wrap;gap:6px;"></div>
            </div>
            <style>
                .dtsc-datelist-chip{display:inline-flex;align-items:center;gap:6px;background:#f0f0f1;border:1px solid #c3c4c7;border-radius:4px;padding:3px 6px 3px 10px;font-size:13px;}
                .dtsc-datelist-chip button{border:0;background:none;cursor:pointer;color:#b32d2e;font-size:16px;line-height:1;padding:0 2px;}
                .dtsc-datelist-empty{color:#787c82;font-style:italic;}
            </style>
            <script>
            (function(){
                var hidden = document.getElementById(<?php echo wp_json_encode( $id ); ?>);
                if ( ! hidden ) { return; }
                var wrap = hidden.closest('.dtsc-datelist');
                var dateInput = wrap.querySelector('.dtsc-datelist-input');
                var addBtn = wrap.querySelector('.dtsc-datelist-add');
                var chips = wrap.querySelector('.dtsc-datelist-chips');
                function getDates(){ return hidden.value.split(',').map(function(x){return x.trim();}).filter(Boolean); }
                function setDates(arr){
                    arr = arr.filter(function(v,i){ return arr.indexOf(v) === i; }).sort();
                    hidden.value = arr.join(',');
                    render(arr);
                }
                function fmt(d){
                    var p = d.split('-');
                    if ( p.length !== 3 ) { return d; }
                    var dt = new Date(+p[0], +p[1]-1, +p[2]);
                    if ( isNaN(dt.getTime()) ) { return d; }
                    return dt.toLocaleDateString('en-ZA', {weekday:'short', day:'numeric', month:'short', year:'numeric'});
                }
                function render(arr){
                    chips.innerHTML = '';
                    if ( ! arr.length ) { chips.innerHTML = '<span class="dtsc-datelist-empty">No dates blocked.</span>'; return; }
                    arr.forEach(function(d){
                        var chip = document.createElement('span'); chip.className = 'dtsc-datelist-chip';
                        var label = document.createElement('span'); label.textContent = fmt(d); chip.appendChild(label);
                        var x = document.createElement('button'); x.type = 'button'; x.innerHTML = '&times;'; x.setAttribute('aria-label','Remove ' + d);
                        x.addEventListener('click', function(){ setDates(getDates().filter(function(v){ return v !== d; })); });
                        chip.appendChild(x); chips.appendChild(chip);
                    });
                }
                addBtn.addEventListener('click', function(){
                    var v = dateInput.value;
                    if ( ! v ) { return; }
                    var arr = getDates(); arr.push(v); setDates(arr); dateInput.value = '';
                });
                render(getDates());
            })();
            </script>
            <?php
        } else {
            printf(
                '<input type="text" id="%1$s" name="%1$s" value="%2$s" class="regular-text" />',
                esc_attr( $id ),
                esc_attr( $value )
            );
        }

        if ( $desc ) {
            printf( '<p class="description">%s</p>', wp_kses( $desc, array( 'code' => array() ) ) );
        }
    }

    /**
     * Intro text for the In-house Delivery section: live summary of the rule.
     */
    public function render_delivery_section_intro() {
        $s = DTSC_Delivery_Pricing::settings();
        echo '<p>Delivery is done in-house and charged per km of road distance from the store. Customers outside the radius can only choose collection.</p>';
        printf(
            '<p><strong>Currently:</strong> %1$s per km, up to %2$s km (%3$s)%4$s. Example: a 10 km delivery costs %5$s.</p>',
            wp_kses_post( wc_price( $s['rate_per_km'] ) ),
            esc_html( DTSC_Delivery_Pricing::fmt_km( $s['max_km'] ) ),
            esc_html( 'straight' === $s['radius_mode'] ? 'straight line' : 'by road' ),
            $s['min_fee'] > 0 ? ', minimum ' . wp_kses_post( wc_price( $s['min_fee'] ) ) : '',
            wp_kses_post( wc_price( DTSC_Delivery_Pricing::calculate_fee( 10, $s ) ) )
        );
    }

    /**
     * "Test an address" tool. Not a setting; posts to an admin-only AJAX
     * action that runs a live lookup with the saved settings.
     */
    private function render_test_tool() {
        $nonce = wp_create_nonce( 'dtsc_admin_test_delivery' );
        ?>
        <hr />
        <h2>Test delivery pricing</h2>
        <p>Check the Google key and the delivery settings: enter any address to see its distance from the store and the fee a customer would pay. Uses the <strong>saved</strong> settings, so save changes first.</p>
        <p>
            <input type="text" id="dtsc-test-address" class="regular-text" placeholder="e.g. Menlyn Maine, Pretoria" />
            <button type="button" class="button" id="dtsc-test-btn">Test address</button>
        </p>
        <div id="dtsc-test-result" style="display:none;max-width:640px;padding:12px 14px;background:#fff;border:1px solid #c3c4c7;border-radius:4px;"></div>
        <script>
        (function () {
            var btn = document.getElementById('dtsc-test-btn');
            var input = document.getElementById('dtsc-test-address');
            var out = document.getElementById('dtsc-test-result');
            if (!btn) { return; }
            function esc(v) { var d = document.createElement('div'); d.textContent = v == null ? '' : String(v); return d.innerHTML; }
            function run() {
                var address = input.value.trim();
                if (!address) { input.focus(); return; }
                btn.disabled = true; btn.textContent = 'Testing...';
                out.style.display = 'block'; out.innerHTML = 'Looking up distance...';
                var body = new URLSearchParams({ action: 'dtsc_admin_test_delivery', nonce: <?php echo wp_json_encode( $nonce ); ?>, address: address });
                fetch(<?php echo wp_json_encode( admin_url( 'admin-ajax.php' ) ); ?>, { method: 'POST', credentials: 'same-origin', body: body })
                    .then(function (r) { return r.json(); })
                    .then(function (resp) {
                        if (!resp || !resp.success) {
                            out.innerHTML = '<strong style="color:#b32d2e;">' + esc((resp && resp.data && resp.data.message) || 'Lookup failed.') + '</strong>';
                            return;
                        }
                        var d = resp.data;
                        var rows = [
                            ['Answered by', d.source],
                            ['From', d.origin],
                            ['To', d.destination],
                            ['Road distance', d.road_km + ' km' + (d.duration ? ' (about ' + d.duration + ')' : '')],
                            ['Straight line', d.straight_km + (String(d.straight_km).indexOf('n/a') === 0 ? '' : ' km')],
                            ['Radius check', (d.radius_mode === 'straight' ? 'straight line' : 'road distance') + ', max ' + d.max_km + ' km'],
                            ['Result', d.in_range ? '<strong style="color:#008a20;">Delivers</strong>' : '<strong style="color:#b32d2e;">Outside the delivery radius</strong>'],
                            ['Delivery fee', d.fee]
                        ];
                        out.innerHTML = '<table class="widefat striped" style="border:0;"><tbody>' + rows.map(function (r) {
                            return '<tr><th style="width:140px;">' + esc(r[0]) + '</th><td>' + (r[0] === 'Result' ? r[1] : esc(r[1])) + '</td></tr>';
                        }).join('') + '</tbody></table>';
                    })
                    .catch(function () { out.innerHTML = '<strong style="color:#b32d2e;">Request failed.</strong>'; })
                    .then(function () { btn.disabled = false; btn.textContent = 'Test address'; });
            }
            btn.addEventListener('click', run);
            input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); run(); } });
        })();
        </script>
        <?php
    }

    /**
     * Sanitize a comma-separated list of Y-m-d dates.
     */
    public function sanitize_date_list( $value ) {
        $parts = array_filter( array_map( 'trim', explode( ',', (string) $value ) ) );
        $valid = array();
        foreach ( $parts as $p ) {
            $d = DateTime::createFromFormat( 'Y-m-d', $p );
            if ( $d && $d->format( 'Y-m-d' ) === $p && ! in_array( $p, $valid, true ) ) {
                $valid[] = $p;
            }
        }
        sort( $valid );
        return implode( ',', $valid );
    }

    /**
     * Sanitize checkbox values.
     */
    public function sanitize_checkbox( $value ) {
        return ( $value === 'yes' ) ? 'yes' : 'no';
    }

    /**
     * Render the settings page.
     */
    public function render_settings_page() {
        if ( ! current_user_can( 'manage_woocommerce' ) ) {
            return;
        }
        ?>
        <div class="wrap">
            <h1>Melinda's Kitchen Checkout Settings</h1>
            <form method="post" action="options.php">
                <?php
                settings_fields( 'dtsc_settings_group' );
                do_settings_sections( 'dtsc-settings' );
                submit_button();
                ?>
            </form>

            <?php $this->render_test_tool(); ?>

            <hr />
            <h2>Shortcode</h2>
            <p>Use the shortcode <code>[melindas_kitchen_checkout]</code> on your checkout page.</p>
            <p>Make sure to switch from Checkout Blocks to the Classic Checkout shortcode. See the README for detailed instructions.</p>
        </div>
        <?php
    }
}
