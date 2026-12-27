CREATE TABLE "dataRoomUploadTokens" (
	"id" uuid PRIMARY KEY,
	"roomId" uuid NOT NULL,
	"name" bytea,
	"userId" uuid,
	"guestId" uuid,
	"secretHash" varchar(128) NOT NULL,
	"uploadsLeft" integer,
	"expiresAt" timestamp NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "dataRoomUploadTokens_maker_check" CHECK (num_nonnulls("userId", "guestId") > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "dataRoomUploadTokens_room_secret_idx" ON "dataRoomUploadTokens" ("roomId","secretHash");--> statement-breakpoint
CREATE INDEX "dataRoomUploadTokens_userId_idx" ON "dataRoomUploadTokens" ("userId");--> statement-breakpoint
CREATE INDEX "dataRoomUploadTokens_guestId_idx" ON "dataRoomUploadTokens" ("guestId");--> statement-breakpoint
CREATE INDEX "dataRoomUploadTokens_expiresAt_idx" ON "dataRoomUploadTokens" ("expiresAt");--> statement-breakpoint
ALTER TABLE "dataRoomUploadTokens" ADD CONSTRAINT "dataRoomUploadTokens_roomId_dataRooms_id_fkey" FOREIGN KEY ("roomId") REFERENCES "dataRooms"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomUploadTokens" ADD CONSTRAINT "dataRoomUploadTokens_userId_users_id_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "dataRoomUploadTokens" ADD CONSTRAINT "dataRoomUploadTokens_guestId_dataRoomGuests_id_fkey" FOREIGN KEY ("guestId") REFERENCES "dataRoomGuests"("id") ON DELETE CASCADE;