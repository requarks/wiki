-- Two corrections to what `pageLinks` records, both of which left links drawn red that are not.
--
-- A link to another site of this instance -- an absolute URL on that site's hostname -- was recorded
-- as a link into that site, and marked red when nothing was at its path there. It is now an external
-- link like any other and not recorded at all: a red link is one class in a render served to every
-- reader of the page, so it cannot keep a page on a site somebody may not read from them. Those rows
-- are deleted.
--
-- A link to a site's root -- `/`, `/fr` -- was recorded as pointing at the empty path, where no page is
-- ever stored: the home page is stored at `home`. So every such link was red, and the home page never
-- listed it as a backlink. Those rows are rewritten.
--
-- The renders carry the broken-link class the old rows put on them, which is an attribute inside
-- stored HTML and not something to edit with a regular expression, so the page-link rebuild (Admin ->
-- Utilities) is queued to take it off -- only on an installation holding such a link, since it reads
-- every render in the wiki. It runs in a worker once the scheduler starts, and works the rows out
-- again from scratch, so it agrees with the statements below.
INSERT INTO "jobs" ("task", "useWorker")
SELECT 'rebuildPageLinks', true
WHERE EXISTS (
	SELECT 1 FROM "pageLinks"
	WHERE "targetSiteId" <> "siteId" OR ("kind" = 'page' AND "targetPath" = '')
);
--> statement-breakpoint
DELETE FROM "pageLinks" WHERE "targetSiteId" <> "siteId";
--> statement-breakpoint
UPDATE "pageLinks"
SET "targetPath" = 'home'
WHERE "kind" = 'page' AND "targetPath" = '';
