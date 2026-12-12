-- A group's global permissions are a set: each name is stored once.
--
-- Nothing stopped a list from naming a permission twice, and the check deciding whether a group's
-- permissions had changed compared lengths and looked one way only, so a stored duplicate was a spare
-- slot -- a caller holding `write:groups`, who may not change the list at all, could swap the copy
-- for any permission they liked, `manage:system` included. The comparison is a set comparison now and
-- the API refuses a list with a repeat; this removes the repeats an installation already holds, keeping
-- each name where it first appeared.
--
-- What a group grants is unchanged, so no session needs refreshing. Only rows holding a repeat are
-- written, so running it again changes nothing.
UPDATE "groups" AS g
SET "permissions" = (
	SELECT coalesce(jsonb_agg(d."value" ORDER BY d."first"), '[]'::jsonb)
	FROM (
		SELECT e."value", min(e."ord") AS "first"
		FROM jsonb_array_elements(g."permissions") WITH ORDINALITY AS e("value", "ord")
		GROUP BY e."value"
	) AS d
)
WHERE jsonb_typeof(g."permissions") = 'array'
	AND jsonb_array_length(g."permissions") > (
		SELECT count(DISTINCT e."value") FROM jsonb_array_elements(g."permissions") AS e("value")
	);
