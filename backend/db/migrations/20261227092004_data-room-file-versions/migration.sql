ALTER TABLE "dataRooms" ADD COLUMN "allowAssistants" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dataRoomFileChunks" ADD COLUMN "contentId" uuid;--> statement-breakpoint
ALTER TABLE "dataRoomFileChunks" ADD COLUMN "snapshotId" uuid;--> statement-breakpoint
ALTER TABLE "dataRoomFiles" ADD COLUMN "contentId" uuid;--> statement-breakpoint
ALTER TABLE "dataRoomSnapshots" ADD COLUMN "contentId" uuid;--> statement-breakpoint
ALTER TABLE "dataRoomSnapshots" ADD COLUMN "size" bigint;--> statement-breakpoint
ALTER TABLE "dataRoomSnapshots" ADD COLUMN "digest" bytea;--> statement-breakpoint
ALTER TABLE "dataRoomUploadTokens" ADD COLUMN "overwrite" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dataRoomUploadTokens" ADD COLUMN "via" varchar(16);--> statement-breakpoint
-- What is stored already keeps its bytes as they are: they are sealed for the id of their file, which is
-- therefore what their content is called.
UPDATE "dataRoomFiles" SET "contentId" = "id" WHERE "kind" = 'upload';--> statement-breakpoint
UPDATE "dataRoomFileChunks" SET "contentId" = "fileId";--> statement-breakpoint
ALTER TABLE "dataRoomFileChunks" DROP CONSTRAINT "dataRoomFileChunks_pkey";--> statement-breakpoint
ALTER TABLE "dataRoomFileChunks" ADD PRIMARY KEY ("contentId","index");--> statement-breakpoint
ALTER TABLE "dataRoomSnapshots" ALTER COLUMN "content" DROP NOT NULL;--> statement-breakpoint
CREATE INDEX "dataRoomFileChunks_fileId_idx" ON "dataRoomFileChunks" ("fileId");--> statement-breakpoint
CREATE INDEX "dataRoomFileChunks_snapshotId_idx" ON "dataRoomFileChunks" ("snapshotId");--> statement-breakpoint
ALTER TABLE "dataRoomFileChunks" ADD CONSTRAINT "dataRoomFileChunks_snapshotId_dataRoomSnapshots_id_fkey" FOREIGN KEY ("snapshotId") REFERENCES "dataRoomSnapshots"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomSnapshots" ADD CONSTRAINT "dataRoomSnapshots_content_check" CHECK (num_nonnulls("content", "contentId") = 1 and num_nonnulls("contentId", "size", "digest") in (0, 3));