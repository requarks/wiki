-- The stored render of a base used to link the pages its cells name by path, and to order its rows by
-- those paths. One render is served to every reader of the base, so it told all of them, guests
-- included, where pages they may not read are, and drafts too. A page is now linked by id
-- (`renderBaseTable` in helpers/baseRender.ts).
--
-- The renders already stored are emptied rather than left until they are next rebuilt, along with the
-- links read out of them, which repeat the paths. Setting "exportedSeq" back is what has the
-- `exportBases` task write both again, within minutes of the boot. A base in the recycle bin is set
-- back too, and rebuilt if it is restored.
UPDATE "pages" SET "render" = ''
WHERE "id" IN (SELECT "pageId" FROM "bases" WHERE "exportedSeq" > 0);
--> statement-breakpoint
DELETE FROM "pageLinks"
WHERE "pageId" IN (SELECT "pageId" FROM "bases" WHERE "exportedSeq" > 0);
--> statement-breakpoint
UPDATE "bases" SET "exportedSeq" = 0 WHERE "exportedSeq" > 0;
