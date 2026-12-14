CREATE TABLE "samlAssertions" (
	"keyHash" varchar(64) PRIMARY KEY,
	"expiresAt" timestamp NOT NULL
);
--> statement-breakpoint
CREATE INDEX "samlAssertions_expiresAt_idx" ON "samlAssertions" ("expiresAt");--> statement-breakpoint
-- A SAML strategy's Accepted Clock Skew is no longer negative: -1 told node-saml not to check an
-- assertion's timestamps at all, under which an assertion never expires and the replay check has no
-- time after which it may forget one. -1 becomes five minutes, the tolerance most service providers
-- allow, so a strategy set that way to ride out a drifting clock still signs people in; any other
-- negative value, which only ever narrowed the window, becomes 0, the default.
UPDATE "authentication"
SET "config" = jsonb_set(
  "config",
  '{acceptedClockSkewMs}',
  CASE WHEN trim("config"->>'acceptedClockSkewMs') ~ '^-1(\.0*)?$' THEN '300000'::jsonb ELSE '0'::jsonb END
)
WHERE "module" = 'saml' AND trim("config"->>'acceptedClockSkewMs') ~ '^-[0-9]';
