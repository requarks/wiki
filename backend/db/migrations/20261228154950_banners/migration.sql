CREATE TABLE "banners" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"title" varchar(255) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"icon" varchar(255) DEFAULT '' NOT NULL,
	"color" varchar(255) DEFAULT 'blue' NOT NULL,
	"isEnabled" boolean DEFAULT true NOT NULL,
	"tags" text[] NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	"siteId" uuid NOT NULL
);
--> statement-breakpoint
CREATE INDEX "banners_siteId_idx" ON "banners" ("siteId");--> statement-breakpoint
ALTER TABLE "banners" ADD CONSTRAINT "banners_siteId_sites_id_fkey" FOREIGN KEY ("siteId") REFERENCES "sites"("id") ON DELETE CASCADE;