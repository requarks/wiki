CREATE TABLE "cspReports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"directive" varchar(64) NOT NULL,
	"blocked" varchar(255) NOT NULL,
	"disposition" varchar(16) NOT NULL,
	"documentUrl" varchar(1024) DEFAULT '' NOT NULL,
	"sourceFile" varchar(1024) DEFAULT '' NOT NULL,
	"lineNumber" integer,
	"count" integer DEFAULT 1 NOT NULL,
	"firstSeenAt" timestamp DEFAULT now() NOT NULL,
	"lastSeenAt" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cspReports_kind_idx" ON "cspReports" ("directive","blocked","disposition");--> statement-breakpoint
CREATE INDEX "cspReports_lastSeenAt_idx" ON "cspReports" ("lastSeenAt");--> statement-breakpoint
-- The Content-Security-Policy and the framing setting change shape. The policy was a string with an
-- on/off switch (`cspDirectives`, `enforceCsp`) and becomes `csp`: a mode (OFF / REPORT_ONLY /
-- ENFORCE) and a map of directive name to its sources. The iframe switch (`disallowIframe`, DENY when
-- on and SAMEORIGIN when off) becomes `framing`: a mode (NONE / SELF / ORIGINS) and a list of origins.
--
-- What an installation sends must not change, so this reproduces what the old code did with the
-- string. It was split on `;` and on whitespace, the name lower-cased, and a name given twice kept
-- its LAST value, which is what was sent. It was sent only when on AND not empty.
--
-- `frame-ancestors` leaves the policy, being the framing setting's now. In an enforced policy it was
-- what browsers obeyed -- it overrides `X-Frame-Options` -- so there it becomes the framing setting:
-- `'none'` alone (or no sources) is NONE, `'self'` alone is SELF, and anything else is ORIGINS with
-- those sources (ORIGINS always allows the wiki itself too). Where the policy was not enforced it did
-- nothing, and the framing setting comes from the old switch. `report-to` is dropped: no
-- `Reporting-Endpoints` header ever named its group, so it never sent anything.
--
-- Only where the old keys are still present, so that running it again changes nothing.
WITH "directives" AS (
	SELECT DISTINCT ON (lower(p."parts"[1]))
		lower(p."parts"[1]) AS "name",
		to_jsonb(coalesce(p."parts"[2:], ARRAY[]::text[])) AS "sources"
	FROM "settings" s,
		unnest(string_to_array(coalesce(s."value" ->> 'cspDirectives', ''), ';'))
			WITH ORDINALITY AS c("chunk", "ord"),
		LATERAL (SELECT regexp_split_to_array(btrim(c."chunk"), '\s+') AS "parts") p
	WHERE s."key" = 'security' AND btrim(c."chunk") <> ''
	ORDER BY lower(p."parts"[1]), c."ord" DESC
),
"old" AS (
	SELECT
		coalesce((s."value" ->> 'enforceCsp')::boolean, false)
			AND coalesce(s."value" ->> 'cspDirectives', '') <> '' AS "enforced",
		coalesce((s."value" ->> 'disallowIframe')::boolean, true) AS "disallowIframe",
		coalesce(
			(
				SELECT jsonb_object_agg(d."name", d."sources")
				FROM "directives" d
				WHERE d."name" NOT IN ('frame-ancestors', 'report-to')
			),
			'{}'::jsonb
		) AS "policy",
		(SELECT d."sources" FROM "directives" d WHERE d."name" = 'frame-ancestors') AS "ancestors"
	FROM "settings" s
	WHERE s."key" = 'security'
)
UPDATE "settings"
SET "value" = ("settings"."value" - 'enforceCsp' - 'cspDirectives' - 'disallowIframe') || jsonb_build_object(
		'csp',
		jsonb_build_object(
			'mode',
			CASE WHEN o."enforced" AND o."policy" <> '{}'::jsonb THEN 'ENFORCE' ELSE 'OFF' END,
			'directives',
			o."policy"
		),
		'framing',
		CASE
			WHEN o."enforced" AND o."ancestors" IS NOT NULL THEN
				CASE
					WHEN NOT EXISTS (
						SELECT 1 FROM jsonb_array_elements_text(o."ancestors") a("source")
						WHERE lower(a."source") <> '''none'''
					) THEN jsonb_build_object('mode', 'NONE', 'origins', '[]'::jsonb)
					WHEN NOT EXISTS (
						SELECT 1 FROM jsonb_array_elements_text(o."ancestors") a("source")
						WHERE lower(a."source") NOT IN ('''none''', '''self''')
					) THEN jsonb_build_object('mode', 'SELF', 'origins', '[]'::jsonb)
					ELSE jsonb_build_object(
						'mode',
						'ORIGINS',
						'origins',
						(
							SELECT jsonb_agg(DISTINCT a."source")
							FROM jsonb_array_elements_text(o."ancestors") a("source")
							WHERE a."source" NOT LIKE '''%'
						)
					)
				END
			ELSE jsonb_build_object(
				'mode',
				CASE WHEN o."disallowIframe" THEN 'NONE' ELSE 'SELF' END,
				'origins',
				'[]'::jsonb
			)
		END
	)
FROM "old" o
WHERE "settings"."key" = 'security'
	AND ("settings"."value" ? 'enforceCsp'
		OR "settings"."value" ? 'cspDirectives'
		OR "settings"."value" ? 'disallowIframe');
