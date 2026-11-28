-- A setting of the site's theme, off: underline every link in page content for every reader, the
-- site-wide counterpart of the reader's own Underline Links setting.
--
-- A data migration because a site's settings are read back from the `config` JSONB column verbatim,
-- so a key added in the code is missing from every site that already exists. Off as it is for a new
-- site -- nothing a reader is shown changes until an administrator turns it on.
--
-- Only where the key is absent, so that running it again changes nothing.
UPDATE "sites"
SET "config" = jsonb_set(
		"config",
		'{theme}',
		'{"underlineLinks":false}'::jsonb || coalesce("config" -> 'theme', '{}'::jsonb),
		true
	)
WHERE "config" -> 'theme' -> 'underlineLinks' IS NULL;
