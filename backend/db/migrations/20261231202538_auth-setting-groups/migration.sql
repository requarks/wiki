-- Passkeys, profile editing and personal access tokens (Admin → Authentication → Configuration) can each
-- be limited to some groups. The switch each one was becomes an object: a mode (ALL / ONLY / EXCEPT /
-- NONE) and the groups that ONLY and EXCEPT are about.
--
-- What an installation allows must not change by upgrading, so on becomes ALL and off becomes NONE. A
-- switch the row does not have was on, and stays so through the defaults in `base.yml`.
--
-- Only where the value is still a switch, so that running it again changes nothing.
UPDATE "settings"
SET "value" = "value" || (
		SELECT jsonb_object_agg(
			k."name",
			jsonb_build_object(
				'mode',
				CASE WHEN "value" -> k."name" = 'false'::jsonb THEN 'NONE' ELSE 'ALL' END,
				'groups',
				'[]'::jsonb
			)
		)
		FROM unnest(ARRAY['allowPasskeys', 'allowProfileEditing', 'allowPersonalTokens']) AS k("name")
		WHERE jsonb_typeof("value" -> k."name") = 'boolean'
	)
WHERE "key" = 'auth'
	AND (
		jsonb_typeof("value" -> 'allowPasskeys') = 'boolean'
		OR jsonb_typeof("value" -> 'allowProfileEditing') = 'boolean'
		OR jsonb_typeof("value" -> 'allowPersonalTokens') = 'boolean'
	);
