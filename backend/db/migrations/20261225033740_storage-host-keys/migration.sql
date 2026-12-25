CREATE TABLE "storageHostKeys" (
	"targetId" uuid PRIMARY KEY,
	"host" text NOT NULL,
	"type" varchar(64) NOT NULL,
	"key" text NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "storageHostKeys" ADD CONSTRAINT "storageHostKeys_targetId_storage_id_fkey" FOREIGN KEY ("targetId") REFERENCES "storage"("id") ON DELETE CASCADE;