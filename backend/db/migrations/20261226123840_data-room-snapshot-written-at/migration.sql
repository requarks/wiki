-- When the text in a recovery copy was written, which decides whether somebody who came in by a link may
-- see it. It was never recorded for the copies already there, so they are given the earliest it can have
-- been, when the document was added: a copy is then withheld where that is not certain. Members see them
-- as before, and all of them are gone within a day.
ALTER TABLE "dataRoomSnapshots" ADD COLUMN "writtenAt" timestamp;--> statement-breakpoint
UPDATE "dataRoomSnapshots" s
SET "writtenAt" = f."createdAt"
FROM "dataRoomFiles" f
WHERE f."id" = s."fileId";--> statement-breakpoint
ALTER TABLE "dataRoomSnapshots" ALTER COLUMN "writtenAt" SET NOT NULL;
