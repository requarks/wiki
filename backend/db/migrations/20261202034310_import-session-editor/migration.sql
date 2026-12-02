ALTER TABLE "importSessions" ADD COLUMN "editor" varchar(16) DEFAULT 'visual' NOT NULL;--> statement-breakpoint
UPDATE "importSessions" SET "editor" = 'markdown' WHERE "htmlConversion" = 'html';
