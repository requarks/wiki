-- A display setting of the site's navigation, off: draw every sidebar menu item on a single line,
-- cutting a label too long for it short with an ellipsis, rather than wrapping it onto the next.
--
-- A data migration because a site's settings are read back from the `config` JSONB column verbatim,
-- so a key added in the code is missing from every site that already exists. Off as it is for a new
-- site -- nothing a reader is shown changes until an administrator turns it on.
--
-- Only where the key is absent, so that running it again changes nothing.
UPDATE "sites"
SET "config" = jsonb_set(
		"config",
		'{navigation}',
		'{"truncateItems":false}'::jsonb || coalesce("config" -> 'navigation', '{}'::jsonb),
		true
	)
WHERE "config" -> 'navigation' -> 'truncateItems' IS NULL;
