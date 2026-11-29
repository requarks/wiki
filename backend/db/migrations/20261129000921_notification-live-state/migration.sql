-- A notification event's page snapshot says whether the page was live when the event was written
-- (`page.isLive`), in place of its `publishState`: the fan-out tells a page that was not live only to
-- whoever may see it while it is not, and the publish state alone cannot say that for a scheduled
-- page, whose window decides.
--
-- Only the events still waiting to be fanned out. A processed event is never read again -- what an
-- entry shows was copied out of it when it was written -- and is purged with the rest.
--
-- Taken from the page row, as `emit` does, with the same condition as `liveCondition`. A page that is
-- gone -- a deletion written and done before the upgrade -- has only its snapshot to go by, where
-- `published` is live and anything else, a scheduled page included, is taken as not live, which tells
-- fewer people. Only where `isLive` is absent, so that running it again changes nothing.
UPDATE "notificationEvents" e
SET "data" = jsonb_set(
		e."data" #- '{page,publishState}',
		'{page,isLive}',
		to_jsonb(coalesce(
			(
				SELECT p."publishState" = 'published' OR (p."publishState" = 'scheduled'
					AND (p."publishStartDate" IS NULL OR p."publishStartDate" <= (now() AT TIME ZONE 'UTC'))
					AND (p."publishEndDate" IS NULL OR p."publishEndDate" > (now() AT TIME ZONE 'UTC')))
				FROM "pages" p
				WHERE p."id" = (e."data" -> 'page' ->> 'id')::uuid
			),
			e."data" -> 'page' ->> 'publishState' = 'published',
			false
		))
	)
WHERE e."processedAt" IS NULL
	AND jsonb_typeof(e."data" -> 'page') = 'object'
	AND NOT (e."data" -> 'page' ? 'isLive');
