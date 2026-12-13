-- An asset's type is the one its name gives it (`mimeTypeOf` in models/assets.ts), and never one a
-- client declared.
--
-- An upload used to fall back on the request's Content-Type when the name gave no type, and the SVG
-- scan went by the `.svg` extension alone. So a file named anything else and sent as `image/svg+xml`
-- was stored as an SVG nothing had scanned, counted as an image -- which `forceAssetDownload` lets
-- open in place -- and signed for direct access as an SVG, with no policy to stop its scripts. This
-- makes each of those what its name makes it now: `application/octet-stream`, and so `other`.
--
-- Only that one type is put right. Another type declared for an unknown extension is served
-- sandboxed like every asset, has no scan it slipped past, and cannot be told apart in SQL from one
-- the name gave. Only rows still holding the bad pair are written, so running it again changes
-- nothing.
UPDATE "tree" AS t
SET "meta" = jsonb_set(t."meta", '{mimeType}', '"application/octet-stream"')
FROM "assets" AS a
WHERE t."id" = a."id"
	AND a."mimeType" = 'image/svg+xml'
	AND a."fileExt" NOT IN ('svg', 'svgz');
--> statement-breakpoint
UPDATE "assets"
SET "mimeType" = 'application/octet-stream', "kind" = 'other'
WHERE "mimeType" = 'image/svg+xml'
	AND "fileExt" NOT IN ('svg', 'svgz');
