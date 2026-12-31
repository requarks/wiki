-- The limit on authentication attempts (`authRateLimit*`) moves into `rateLimits`, where every limit an
-- administrator can set now is, as `rateLimits.auth`.
--
-- Turning it off used to turn off two more along with it, which are now switches of their own: 2FA codes
-- per account and passwords per data room link. They start out off where it was off, so that what an
-- installation does is not changed by upgrading. The rest of `rateLimits` is what was fixed until now,
-- and comes from the defaults in `base.yml`, as does any field an old row does not have.
--
-- Only where the new key is absent, so that running it again changes nothing.
UPDATE "settings"
SET "value" = (
		"value" - 'authRateLimitEnabled' - 'authRateLimitMax' - 'authRateLimitWindow' - 'authRateLimitBan'
	) || jsonb_build_object(
		'rateLimits',
		jsonb_strip_nulls(
			jsonb_build_object(
				'auth',
				jsonb_build_object(
					'isEnabled',
					"value" -> 'authRateLimitEnabled',
					'max',
					"value" -> 'authRateLimitMax',
					'window',
					"value" -> 'authRateLimitWindow',
					'ban',
					"value" -> 'authRateLimitBan'
				)
			)
		) || CASE
			WHEN "value" -> 'authRateLimitEnabled' = 'false'::jsonb THEN jsonb_build_object(
				'tfaAccount',
				jsonb_build_object('isEnabled', false),
				'dataRoomPassword',
				jsonb_build_object('isEnabled', false)
			)
			ELSE '{}'::jsonb
		END
	)
WHERE "key" = 'security'
	AND NOT "value" ? 'rateLimits';
