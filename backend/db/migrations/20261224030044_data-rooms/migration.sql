CREATE TABLE "dataRoomActivity" (
	"id" uuid PRIMARY KEY,
	"roomId" uuid NOT NULL,
	"entry" bytea NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dataRoomFileChunks" (
	"fileId" uuid,
	"index" integer,
	"data" bytea NOT NULL,
	CONSTRAINT "dataRoomFileChunks_pkey" PRIMARY KEY("fileId","index")
);
--> statement-breakpoint
CREATE TABLE "dataRoomFiles" (
	"id" uuid PRIMARY KEY,
	"roomId" uuid NOT NULL,
	"kind" varchar(16) NOT NULL,
	"name" bytea NOT NULL,
	"mimeType" varchar(255) NOT NULL,
	"size" bigint DEFAULT 0 NOT NULL,
	"state" bytea,
	"digest" bytea,
	"addedBy" bytea NOT NULL,
	"changedBy" bytea NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dataRoomGuests" (
	"id" uuid PRIMARY KEY,
	"roomId" uuid NOT NULL,
	"passId" uuid NOT NULL,
	"userId" uuid,
	"name" bytea,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"lastSeenAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dataRoomMembers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"roomId" uuid NOT NULL,
	"userId" uuid,
	"groupId" uuid,
	"role" varchar(16) NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "dataRoomMembers_member_check" CHECK (num_nonnulls("userId", "groupId") = 1),
	CONSTRAINT "dataRoomMembers_role_check" CHECK ("role" IN ('viewer', 'editor') OR ("role" = 'manager' AND "userId" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "dataRoomPasses" (
	"id" uuid PRIMARY KEY,
	"roomId" uuid NOT NULL,
	"label" bytea NOT NULL,
	"secretHash" varchar(128) NOT NULL,
	"passwordHash" varchar(128),
	"role" varchar(16) NOT NULL,
	"expiresAt" timestamp,
	"creatorId" uuid,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"lastUsedAt" timestamp
);
--> statement-breakpoint
CREATE TABLE "dataRoomSnapshots" (
	"id" uuid PRIMARY KEY,
	"fileId" uuid NOT NULL,
	"content" bytea NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dataRooms" (
	"id" uuid PRIMARY KEY,
	"siteId" uuid NOT NULL,
	"key" varchar(32) NOT NULL,
	"name" bytea NOT NULL,
	"wrappedKey" bytea NOT NULL,
	"instanceKeyId" varchar(16) NOT NULL,
	"creatorId" uuid,
	"expiresAt" timestamp,
	"startFileId" uuid,
	"expiryNoticeDays" integer,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"lastActivityAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "dataRoomActivity_roomId_createdAt_idx" ON "dataRoomActivity" ("roomId","createdAt");--> statement-breakpoint
CREATE INDEX "dataRoomFiles_roomId_idx" ON "dataRoomFiles" ("roomId");--> statement-breakpoint
CREATE INDEX "dataRoomGuests_roomId_idx" ON "dataRoomGuests" ("roomId");--> statement-breakpoint
CREATE INDEX "dataRoomGuests_userId_idx" ON "dataRoomGuests" ("userId");--> statement-breakpoint
CREATE UNIQUE INDEX "dataRoomGuests_pass_user_idx" ON "dataRoomGuests" ("passId","userId");--> statement-breakpoint
CREATE UNIQUE INDEX "dataRoomMembers_room_user_idx" ON "dataRoomMembers" ("roomId","userId");--> statement-breakpoint
CREATE UNIQUE INDEX "dataRoomMembers_room_group_idx" ON "dataRoomMembers" ("roomId","groupId");--> statement-breakpoint
CREATE INDEX "dataRoomMembers_userId_idx" ON "dataRoomMembers" ("userId");--> statement-breakpoint
CREATE INDEX "dataRoomMembers_groupId_idx" ON "dataRoomMembers" ("groupId");--> statement-breakpoint
CREATE INDEX "dataRoomPasses_roomId_idx" ON "dataRoomPasses" ("roomId");--> statement-breakpoint
CREATE INDEX "dataRoomSnapshots_fileId_createdAt_idx" ON "dataRoomSnapshots" ("fileId","createdAt");--> statement-breakpoint
CREATE INDEX "dataRoomSnapshots_createdAt_idx" ON "dataRoomSnapshots" ("createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX "dataRooms_key_key" ON "dataRooms" ("key");--> statement-breakpoint
CREATE INDEX "dataRooms_siteId_idx" ON "dataRooms" ("siteId");--> statement-breakpoint
CREATE INDEX "dataRooms_expiresAt_idx" ON "dataRooms" ("expiresAt");--> statement-breakpoint
ALTER TABLE "dataRoomActivity" ADD CONSTRAINT "dataRoomActivity_roomId_dataRooms_id_fkey" FOREIGN KEY ("roomId") REFERENCES "dataRooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomFileChunks" ADD CONSTRAINT "dataRoomFileChunks_fileId_dataRoomFiles_id_fkey" FOREIGN KEY ("fileId") REFERENCES "dataRoomFiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomFiles" ADD CONSTRAINT "dataRoomFiles_roomId_dataRooms_id_fkey" FOREIGN KEY ("roomId") REFERENCES "dataRooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomGuests" ADD CONSTRAINT "dataRoomGuests_roomId_dataRooms_id_fkey" FOREIGN KEY ("roomId") REFERENCES "dataRooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomGuests" ADD CONSTRAINT "dataRoomGuests_passId_dataRoomPasses_id_fkey" FOREIGN KEY ("passId") REFERENCES "dataRoomPasses"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomGuests" ADD CONSTRAINT "dataRoomGuests_userId_users_id_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomMembers" ADD CONSTRAINT "dataRoomMembers_roomId_dataRooms_id_fkey" FOREIGN KEY ("roomId") REFERENCES "dataRooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomMembers" ADD CONSTRAINT "dataRoomMembers_userId_users_id_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomMembers" ADD CONSTRAINT "dataRoomMembers_groupId_groups_id_fkey" FOREIGN KEY ("groupId") REFERENCES "groups"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomPasses" ADD CONSTRAINT "dataRoomPasses_roomId_dataRooms_id_fkey" FOREIGN KEY ("roomId") REFERENCES "dataRooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomPasses" ADD CONSTRAINT "dataRoomPasses_creatorId_users_id_fkey" FOREIGN KEY ("creatorId") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "dataRoomSnapshots" ADD CONSTRAINT "dataRoomSnapshots_fileId_dataRoomFiles_id_fkey" FOREIGN KEY ("fileId") REFERENCES "dataRoomFiles"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRooms" ADD CONSTRAINT "dataRooms_siteId_sites_id_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRooms" ADD CONSTRAINT "dataRooms_creatorId_users_id_fkey" FOREIGN KEY ("creatorId") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "dataRooms" ADD CONSTRAINT "dataRooms_startFileId_dataRoomFiles_id_fkey" FOREIGN KEY ("startFileId") REFERENCES "dataRoomFiles"("id") ON DELETE SET NULL;--> statement-breakpoint
-- The Data Rooms switch and its settings, for every site that already exists. A site's settings are
-- read back verbatim and never merged with the defaults a new site is created with (see the note in
-- `20260914043258_visual_editor`), so the code has nothing to fall back on where they are missing.
-- Off, as on a new site. A `config` with no `features` object at all is left alone, as there:
-- `jsonb_set` cannot create a key whose parent is missing.
UPDATE "sites"
SET "config" = jsonb_set("config", '{features,dataRooms}', 'false'::jsonb, true)
WHERE jsonb_typeof("config" -> 'features') = 'object'
	AND "config" -> 'features' -> 'dataRooms' IS NULL;
--> statement-breakpoint
UPDATE "sites"
SET "config" = jsonb_set(
		"config",
		'{dataRooms}',
		'{"defaultLifetimeDays":30,"maxLifetimeDays":90,"allowNeverExpire":false,"maxRoomSize":262144000}'::jsonb,
		true
	)
WHERE "config" -> 'dataRooms' IS NULL;
