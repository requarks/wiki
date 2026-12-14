-- What a storage target reaches is decided by its own configuration and by the storage settings
-- under Admin → Security (`security.storageAllow*`), the same for every caller: `manage:system` no
-- longer configures a target any differently. What was stored under the old rules is brought into
-- line with the new ones below.

-- An Azure target's account name is 3 to 24 lowercase letters and digits, the rule Azure itself
-- names storage accounts by, and nothing else (`pattern` on `accountName` in
-- modules/storage/azure/definition.yml, checked by `storage.validateConfig` for every caller).
--
-- The module builds the account's address as `https://<accountName>.blob.core.windows.net`, and
-- nothing used to check the name: one carrying a host of its own (`attacker.example/x`) moved the
-- address there, and the token of the machine's managed identity went with every request. So a
-- stored name that breaks the rule goes:
--
-- - Lowercased and trimmed where that alone makes it valid, since DNS ignores case and an account
--   typed with capitals has been working all along.
-- - Emptied otherwise, which is the target left unconfigured: it fails every operation, and its
--   Status card says so, rather than connecting anywhere.
UPDATE "storage"
SET "config" = jsonb_set(
  "config",
  '{accountName}',
  to_jsonb(
    CASE
      WHEN lower(btrim("config"->>'accountName')) ~ '^[a-z0-9]{3,24}$'
        THEN lower(btrim("config"->>'accountName'))
      ELSE ''
    END
  )
)
WHERE "module" = 'azure'
  AND "config"->>'accountName' !~ '^([a-z0-9]{3,24})?$';

-- A git target's remote has to be a repository on another server, for everybody
-- (`storage.checkGitRemote`, which refuses a stored value as well as a new one). A path, a
-- `file://` URL, a remote helper (`ext::`, `fd::`) or another scheme is emptied, which leaves
-- the target a purely local repository, committed to and never pushed. What is kept is held to
-- stricter patterns than git's own, so anything this lets through is a network remote by
-- `gitRemoteKind` as well: an https://, http://, ssh:// or git:// URL, user@host:path, or a bare
-- host/path, which git is handed as https://.
UPDATE "storage"
SET "config" = jsonb_set("config", '{repoUrl}', '""')
WHERE "module" = 'git'
  AND "config" ? 'repoUrl'
  AND NOT (
    CASE WHEN "config"->>'repoUrl' = '' THEN true
     WHEN "config"->>'repoUrl' ~* '^(https?|ssh|git)://([A-Za-z0-9_.~!$&()*+,;=:][A-Za-z0-9_.~!$&()*+,;=:%-]*@)?[A-Za-z0-9_[][A-Za-z0-9_.:[\]-]*(/|$)' THEN true
     WHEN "config"->>'repoUrl' ~ '^([A-Za-z0-9_.][A-Za-z0-9_.+-]*@)?([A-Za-z0-9_][A-Za-z0-9_.-]*|\[[0-9A-Fa-f:.]+\]):'
      AND "config"->>'repoUrl' !~ '^[A-Za-z]:([\\/]|$)' AND "config"->>'repoUrl' !~ '^[A-Za-z][A-Za-z0-9+.-]*:(//|:)' THEN true
     WHEN "config"->>'repoUrl' ~ '^[A-Za-z0-9_][A-Za-z0-9_.-]*(/[^[:space:]]*)?$' THEN true
     ELSE false END
  );

-- The git binary is `gitBinaryPath` in config.yml now, the operator's to set: it is a program this
-- server runs. Empty there is the one on PATH, as an empty value here always was.
UPDATE "storage"
SET "config" = "config" - 'gitBinaryPath'
WHERE "module" = 'git' AND "config" ? 'gitBinaryPath';

-- A GCS target always connects to Google's own endpoint: its client sends requests through code
-- paths none of which can be made to check the address it connects to against the storage settings.
UPDATE "storage"
SET "config" = "config" - 'apiEndpoint'
WHERE "module" = 'gcs' AND "config" ? 'apiEndpoint';
