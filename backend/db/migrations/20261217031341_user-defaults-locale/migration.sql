-- The defaults a new account starts with (Admin → Users → Defaults) are now empty for each of the
-- three: the reader's browser zone, and their locale's own date and time formats. They used to be
-- `America/New_York`, `YYYY-MM-DD` and `12h`, seeded into the settings table at setup -- and a stored
-- row is merged over `base.yml`, so the new defaults would never reach an existing installation.
--
-- Only a row still holding exactly the old seed is rewritten. The menu saves all three values at
-- once, so a row differing in any of them was chosen by an administrator and is left as it is.
-- Accounts keep their own preferences: a user's stored zone or format cannot be told apart from one
-- they picked. Running it again changes nothing.
UPDATE "settings"
SET "value" = "value" || '{"timezone": "", "dateFormat": "", "timeFormat": ""}'::jsonb
WHERE "key" = 'userDefaults'
	AND "value"->>'timezone' = 'America/New_York'
	AND "value"->>'dateFormat' = 'YYYY-MM-DD'
	AND "value"->>'timeFormat' = '12h';
