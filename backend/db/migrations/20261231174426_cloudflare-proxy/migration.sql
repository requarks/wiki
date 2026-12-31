-- Trusting Cloudflare as a proxy becomes a switch (`proxyTrust.cloudflare`), with its addresses kept
-- apart and downloaded daily. It used to be stored as the ranges themselves, written out in
-- `proxyTrust.addresses` next to the administrator's own proxies.
--
-- A list holding every one of those ranges is that setting: they come out of it, and the switch goes on.
-- Any other is left alone, and gets the switch from the defaults in `base.yml`, off. Running it again
-- changes nothing, the ranges being gone.
UPDATE "settings"
SET "value" = jsonb_set(
		jsonb_set(
			"value",
			'{proxyTrust,addresses}',
			coalesce(
				(
					SELECT jsonb_agg("entry" ORDER BY "position")
					FROM jsonb_array_elements("value" #> '{proxyTrust,addresses}') WITH ORDINALITY AS "listed"("entry", "position")
					WHERE NOT "cloudflare"."ranges" @> "entry"
				),
				'[]'::jsonb
			)
		),
		'{proxyTrust,cloudflare}',
		'true'::jsonb
	)
FROM (
		SELECT '[
			"173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
			"141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
			"197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
			"104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22", "2400:cb00::/32",
			"2606:4700::/32", "2803:f800::/32", "2405:b500::/32", "2405:8100::/32",
			"2a06:98c0::/29", "2c0f:f248::/32"
		]'::jsonb AS "ranges"
	) AS "cloudflare"
WHERE "key" = 'security'
	AND "value" #>> '{proxyTrust,mode}' = 'ADDRESSES'
	AND "value" #> '{proxyTrust,addresses}' @> "cloudflare"."ranges";
