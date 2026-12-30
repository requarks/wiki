-- The proxy switch (`trustProxy`) becomes a choice of which proxies are believed (`proxyTrust`), with
-- the hostname they forward a setting of its own (`trustForwardedHost`), and the REST API can refuse a
-- hostname no site has (`refuseUnknownHostnames`).
--
-- What an installation does must not change by upgrading, so a switch that was on becomes `ALL`, which
-- is what it always meant: a stricter guess could put every visitor on one address, and so on one login
-- limit. And unknown hostnames go on being answered, since a wiki behind a proxy that does not pass the
-- original `Host` on works today and would not with them refused. An admin alert says so for each
-- (`models/adminAlerts.ts`). A new installation has no row here yet, and is seeded with the
-- stricter values.
--
-- Only where the new key is absent, so that running it again changes nothing.
UPDATE "settings"
SET "value" = ("value" - 'trustProxy') || jsonb_build_object(
		'proxyTrust',
		jsonb_build_object(
			'mode',
			CASE WHEN "value" -> 'trustProxy' = 'true'::jsonb THEN 'ALL' ELSE 'NONE' END,
			'addresses',
			'[]'::jsonb,
			'hops',
			1
		),
		'trustForwardedHost',
		coalesce("value" -> 'trustProxy' = 'true'::jsonb, false),
		'refuseUnknownHostnames',
		false
	)
WHERE "key" = 'security'
	AND NOT "value" ? 'proxyTrust';
