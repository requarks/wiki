CREATE TABLE "siemOutbox" (
	"auditId" uuid PRIMARY KEY,
	"claimedAt" timestamp,
	"createdAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "siemOutbox_createdAt_idx" ON "siemOutbox" ("createdAt");--> statement-breakpoint
ALTER TABLE "siemOutbox" ADD CONSTRAINT "siemOutbox_auditId_auditLog_id_fkey" FOREIGN KEY ("auditId") REFERENCES "auditLog"("id") ON DELETE CASCADE;