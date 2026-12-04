-- Folders created more than once by concurrent writes into a folder that did not exist yet: one row
-- per path is kept and the rest are dropped. Nothing has to move with them, since what is in a folder
-- is addressed by its path rather than by the folder's id. Kept is the copy whose sidebar somebody
-- has put items in, then one with a sidebar of its own at all, then the oldest.
CREATE TEMPORARY TABLE "folderDuplicates" ON COMMIT DROP AS
SELECT "id", "keepId", "siteId", "locale", "folderPath"
FROM (
  SELECT t."id", t."siteId", t."locale", t."folderPath",
    first_value(t."id") OVER copies AS "keepId",
    row_number() OVER copies AS "copy"
  FROM "tree" t
  LEFT JOIN "navigation" n ON n."id" = t."id"
  WHERE t."tree" = 'folder'
  WINDOW copies AS (
    PARTITION BY t."siteId", t."locale", t."folderPath", t."fileName"
    ORDER BY COALESCE(jsonb_array_length(n."items"), 0) > 0 DESC,
      t."navigationMode" <> 'inherit' DESC,
      t."createdAt",
      t."id"
  )
) ranked
WHERE "copy" > 1;--> statement-breakpoint
-- A count only ever reached the copies that existed when it was made, and the oldest saw the most
UPDATE "tree" k
SET "meta" = jsonb_set(k."meta", '{children}', to_jsonb(c."children"))
FROM (
  SELECT d."keepId", max(COALESCE((t."meta"->>'children')::int, 0)) AS "children"
  FROM "folderDuplicates" d
  JOIN "tree" t ON t."id" = d."id" OR t."id" = d."keepId"
  GROUP BY d."keepId"
) c
WHERE k."id" = c."keepId";--> statement-breakpoint
-- Each copy was counted once in the folder holding it
UPDATE "tree" p
SET "meta" = jsonb_set(p."meta", '{children}', to_jsonb(GREATEST(0, COALESCE((p."meta"->>'children')::int, 0) - c."copies")))
FROM (
  SELECT "siteId", "locale", "folderPath", count(*)::int AS "copies"
  FROM "folderDuplicates"
  WHERE "folderPath" <> ''
  GROUP BY "siteId", "locale", "folderPath"
) c
WHERE p."tree" = 'folder'
  AND p."siteId" = c."siteId"
  AND p."locale" = c."locale"
  AND p."folderPath" || encode(convert_to(p."fileName", 'UTF8'), 'hex')::ltree = c."folderPath"
  AND p."id" NOT IN (SELECT "id" FROM "folderDuplicates");--> statement-breakpoint
-- Whatever inherited a dropped copy's sidebar inherits the kept copy's instead
UPDATE "tree" t
SET "navigationId" = d."keepId"
FROM "folderDuplicates" d
WHERE t."navigationId" = d."id";--> statement-breakpoint
-- A menu item opening a dropped copy's menu opens the kept copy's instead, unless the menu already has
-- one doing that: with menus created for new folders and added to the menu above, every copy got an
-- item of its own there. A `menu` item is only ever at the top level of a menu.
UPDATE "navigation" n
SET "items" = (
  SELECT COALESCE(jsonb_agg(m."item" ORDER BY m."ord"), '[]'::jsonb)
  FROM (
    SELECT e."ord",
      CASE
        WHEN d."id" IS NULL THEN e."item"
        ELSE jsonb_set(e."item", '{targetNavId}', to_jsonb(d."keepId"::text))
      END AS "item",
      d."id" IS NOT NULL AS "repointed",
      row_number() OVER (
        PARTITION BY COALESCE(d."keepId"::text, e."item"->>'targetNavId', e."ord"::text)
        ORDER BY d."id" IS NOT NULL, e."ord"
      ) AS "nth"
    FROM jsonb_array_elements(n."items") WITH ORDINALITY AS e("item", "ord")
    LEFT JOIN "folderDuplicates" d ON d."id"::text = e."item"->>'targetNavId'
  ) m
  WHERE NOT (m."repointed" AND m."nth" > 1)
)
WHERE jsonb_typeof(n."items") = 'array'
  AND EXISTS (
    SELECT 1
    FROM jsonb_array_elements(n."items") AS e("item")
    JOIN "folderDuplicates" d ON d."id"::text = e."item"->>'targetNavId'
  );--> statement-breakpoint
DELETE FROM "navigation" n USING "folderDuplicates" d WHERE n."id" = d."id";--> statement-breakpoint
DELETE FROM "tree" t USING "folderDuplicates" d WHERE t."id" = d."id";--> statement-breakpoint
CREATE UNIQUE INDEX "tree_folder_path_key" ON "tree" ("siteId","locale",md5("folderPath"::text),"fileName") WHERE "tree" = 'folder';
