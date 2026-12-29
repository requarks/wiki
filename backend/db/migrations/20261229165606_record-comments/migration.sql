ALTER TABLE "comments" ADD COLUMN "recordId" uuid;--> statement-breakpoint
CREATE INDEX "comments_recordId_idx" ON "comments" ("recordId","createdAt") WHERE "recordId" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_recordId_baseRecords_id_fkey" FOREIGN KEY ("recordId") REFERENCES "baseRecords"("id") ON DELETE CASCADE;