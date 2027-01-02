-- Two security settings nothing ever read go away. `disallowOpenRedirect` was a switch for a check that
-- is always made, wherever a redirect comes off a URL. `uploadMaxFiles` was a limit on the files of one
-- upload, and every file is sent in a request of its own.
UPDATE "settings"
SET "value" = "value" - 'disallowOpenRedirect' - 'uploadMaxFiles'
WHERE "key" = 'security';
