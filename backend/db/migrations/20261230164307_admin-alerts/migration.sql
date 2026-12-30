CREATE TABLE "adminAlerts" (
	"key" varchar(64) PRIMARY KEY,
	"data" jsonb DEFAULT '{}' NOT NULL,
	"raisedAt" timestamp DEFAULT now() NOT NULL,
	"acknowledgedAt" timestamp,
	"acknowledgedById" uuid,
	"resolvedAt" timestamp
);
--> statement-breakpoint
ALTER TABLE "adminAlerts" ADD CONSTRAINT "adminAlerts_acknowledgedById_users_id_fkey" FOREIGN KEY ("acknowledgedById") REFERENCES "users"("id") ON DELETE SET NULL;