CREATE TABLE "baseChanges" (
	"baseId" uuid,
	"seq" bigint,
	"tableId" uuid,
	"userId" uuid,
	"via" varchar(16),
	"bulk" boolean DEFAULT false NOT NULL,
	"ops" jsonb NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "baseChanges_pkey" PRIMARY KEY("baseId","seq")
);
--> statement-breakpoint
CREATE TABLE "baseFields" (
	"id" uuid PRIMARY KEY,
	"tableId" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"type" varchar(32) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"options" jsonb DEFAULT '{}' NOT NULL,
	"position" varchar(255) NOT NULL,
	"deletedAt" timestamp,
	"deletedBy" uuid,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "baseRecords" (
	"id" uuid PRIMARY KEY,
	"tableId" uuid NOT NULL,
	"position" varchar(255) NOT NULL,
	"cells" jsonb DEFAULT '{}' NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"createdBy" uuid,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	"updatedBy" uuid,
	"deletedAt" timestamp,
	"deletedBy" uuid
);
--> statement-breakpoint
CREATE TABLE "baseTables" (
	"id" uuid PRIMARY KEY,
	"baseId" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"color" varchar(16) DEFAULT 'grey' NOT NULL,
	"position" varchar(255) NOT NULL,
	"primaryFieldId" uuid NOT NULL,
	"deletedAt" timestamp,
	"deletedBy" uuid,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "baseViews" (
	"id" uuid PRIMARY KEY,
	"tableId" uuid NOT NULL,
	"name" varchar(255) NOT NULL,
	"type" varchar(16) NOT NULL,
	"position" varchar(255) NOT NULL,
	"config" jsonb DEFAULT '{}' NOT NULL,
	"deletedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bases" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"siteId" uuid NOT NULL,
	"pageId" uuid NOT NULL,
	"seq" bigint DEFAULT 0 NOT NULL,
	"exportedSeq" bigint DEFAULT 0 NOT NULL,
	"structureLocked" boolean DEFAULT false NOT NULL,
	"deletedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "baseChanges_baseId_tableId_seq_idx" ON "baseChanges" ("baseId","tableId","seq");--> statement-breakpoint
CREATE INDEX "baseChanges_baseId_createdAt_idx" ON "baseChanges" ("baseId","createdAt");--> statement-breakpoint
CREATE INDEX "baseFields_tableId_idx" ON "baseFields" ("tableId");--> statement-breakpoint
CREATE UNIQUE INDEX "baseFields_tableId_name_key" ON "baseFields" ("tableId",lower("name")) WHERE "deletedAt" IS NULL;--> statement-breakpoint
CREATE INDEX "baseRecords_tableId_live_idx" ON "baseRecords" ("tableId") WHERE "deletedAt" IS NULL;--> statement-breakpoint
CREATE INDEX "baseRecords_tableId_deleted_idx" ON "baseRecords" ("tableId","deletedAt") WHERE "deletedAt" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "baseTables_baseId_idx" ON "baseTables" ("baseId");--> statement-breakpoint
CREATE INDEX "baseViews_tableId_idx" ON "baseViews" ("tableId");--> statement-breakpoint
CREATE UNIQUE INDEX "bases_pageId_key" ON "bases" ("pageId");--> statement-breakpoint
CREATE INDEX "bases_siteId_idx" ON "bases" ("siteId");--> statement-breakpoint
CREATE INDEX "bases_unexported_idx" ON "bases" ("updatedAt") WHERE "seq" > "exportedSeq" AND "deletedAt" IS NULL;--> statement-breakpoint
ALTER TABLE "baseChanges" ADD CONSTRAINT "baseChanges_baseId_bases_id_fkey" FOREIGN KEY ("baseId") REFERENCES "bases"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "baseChanges" ADD CONSTRAINT "baseChanges_userId_users_id_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "baseFields" ADD CONSTRAINT "baseFields_tableId_baseTables_id_fkey" FOREIGN KEY ("tableId") REFERENCES "baseTables"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "baseFields" ADD CONSTRAINT "baseFields_deletedBy_users_id_fkey" FOREIGN KEY ("deletedBy") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "baseRecords" ADD CONSTRAINT "baseRecords_tableId_baseTables_id_fkey" FOREIGN KEY ("tableId") REFERENCES "baseTables"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "baseRecords" ADD CONSTRAINT "baseRecords_createdBy_users_id_fkey" FOREIGN KEY ("createdBy") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "baseRecords" ADD CONSTRAINT "baseRecords_updatedBy_users_id_fkey" FOREIGN KEY ("updatedBy") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "baseRecords" ADD CONSTRAINT "baseRecords_deletedBy_users_id_fkey" FOREIGN KEY ("deletedBy") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "baseTables" ADD CONSTRAINT "baseTables_baseId_bases_id_fkey" FOREIGN KEY ("baseId") REFERENCES "bases"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "baseTables" ADD CONSTRAINT "baseTables_deletedBy_users_id_fkey" FOREIGN KEY ("deletedBy") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "baseViews" ADD CONSTRAINT "baseViews_tableId_baseTables_id_fkey" FOREIGN KEY ("tableId") REFERENCES "baseTables"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "bases" ADD CONSTRAINT "bases_siteId_sites_id_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE;--> statement-breakpoint
-- The Base editor, for every site that already exists. A site's settings are read back verbatim and
-- never merged with the defaults a new site is created with (see the note in
-- `20260914043258_visual_editor`), so without this an existing site has no `editors.base` and never
-- offers New Base. A `config` with no `editors` object at all is left alone, as there: `jsonb_set`
-- cannot create a key whose parent is missing.
UPDATE "sites"
SET "config" = jsonb_set(
		"config",
		'{editors,base}',
		'{"isActive":true,"config":{}}'::jsonb,
		true
	)
WHERE jsonb_typeof("config" -> 'editors') = 'object'
	AND "config" -> 'editors' -> 'base' IS NULL;
