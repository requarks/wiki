-- Pages in Norwegian were searched without a stemmer: the built-in mapping knew the language as "no",
-- and the two locales there are for it are "nb" and "nn". They now use the "norwegian" dictionary.
--
-- A query is parsed with the dictionary in force when it is made, so a page indexed with another one
-- drops out of the results until it is saved again. The pages in these locales are therefore indexed
-- again here, with the weights `search.indexPage` gives a title, a description and a body.
--
-- Not where the administrator already mapped the locale or its language (Admin → Search Engine): that
-- mapping is still the one in force, and is what the page was indexed with.
UPDATE "pages"
SET "ts" =
	setweight(to_tsvector('pg_catalog.norwegian', coalesce("title", '')), 'A') ||
	setweight(to_tsvector('pg_catalog.norwegian', coalesce("description", '')), 'B') ||
	setweight(to_tsvector('pg_catalog.norwegian', coalesce("searchContent", '')), 'C')
WHERE split_part(replace("locale", '_', '-'), '-', 1) IN ('nb', 'nn')
	AND NOT EXISTS (
		SELECT 1 FROM "settings"
		WHERE "key" = 'search'
			AND (
				"value" -> 'dictOverrides' ? "pages"."locale"
				OR "value" -> 'dictOverrides' ? split_part(replace("pages"."locale", '_', '-'), '-', 1)
			)
	);
