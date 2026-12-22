-- Announce every change to data the app keeps in memory, so each server process can drop its copy.
-- NOTIFY is delivered only when the transaction commits, and identical notices in one transaction
-- are merged, so a bulk update sends one notice per table.
CREATE OR REPLACE FUNCTION mk_notify_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('mk_cache', TG_TABLE_NAME);
  RETURN NULL;
END;
$$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'settings',
    'staff_members',
    'media',
    'navigation_menus',
    'products',
    'product_options',
    'variants',
    'product_images',
    'collections',
    'collection_products',
    'price_breaks',
    'option_sets',
    'product_option_sets',
    'reviews',
    'pages',
    'announcements',
    'faqs',
    'notification_templates',
    'blocked_dates'
  ] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS mk_cache_notify ON %I', t);
    EXECUTE format(
      'CREATE TRIGGER mk_cache_notify AFTER INSERT OR UPDATE OR DELETE OR TRUNCATE ON %I '
      'FOR EACH STATEMENT EXECUTE FUNCTION mk_notify_change()', t);
  END LOOP;
END;
$$;
