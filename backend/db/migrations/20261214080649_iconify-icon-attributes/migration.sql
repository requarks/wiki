-- An `<iconify-icon>` in a page keeps an `icon` only when it is a `prefix:name` reference, and a
-- `width` / `height` only when it is a size (`iconifyIcon` in helpers/sanitizeRender.ts).
--
-- The sanitizer used to let any value through on all three, and the server only replaces an element
-- whose icon it can resolve, so anything else was stored as written for the element to act on in the
-- reader's browser. The element reads an `icon` containing `{` as icon DATA and sets its `body` as
-- the innerHTML of its shadow root, and joins `width` and `height` into the same markup unescaped --
-- so an `<img onerror>` in any of them ran for every reader of the page. This removes each of those
-- attributes that the sanitizer would now refuse; the element is left, empty or at its own size.
--
-- A stored render is cheerio's serialization, so every attribute is `name` or `name="value"` with no
-- `"` inside the value: the prefix below walks whole attributes from the tag's opening, and so never
-- starts or ends inside a value. Each element carries an attribute once, so one pass per attribute
-- finds it in every element. Only removes, and only what fails the check, so running it again changes
-- nothing.
UPDATE "pages"
SET "render" = regexp_replace(
	"render",
	'(<iconify-icon(?:\s+[^\s"''>/=]+(?:="[^"]*")?)*?)\s+icon="(?!\s*[a-z0-9]+(?:-[a-z0-9]+)*:[a-z0-9]+(?:[-.][a-z0-9]+)*\s*")[^"]*"',
	'\1',
	'gi'
)
WHERE "render" LIKE '%<iconify-icon%';
--> statement-breakpoint
UPDATE "pages"
SET "render" = regexp_replace(
	"render",
	'(<iconify-icon(?:\s+[^\s"''>/=]+(?:="[^"]*")?)*?)\s+width="(?!\s*(?:\d*\.?\d+(?:[a-z]{1,4}|%)?|auto|unset|none)\s*")[^"]*"',
	'\1',
	'gi'
)
WHERE "render" LIKE '%<iconify-icon%';
--> statement-breakpoint
UPDATE "pages"
SET "render" = regexp_replace(
	"render",
	'(<iconify-icon(?:\s+[^\s"''>/=]+(?:="[^"]*")?)*?)\s+height="(?!\s*(?:\d*\.?\d+(?:[a-z]{1,4}|%)?|auto|unset|none)\s*")[^"]*"',
	'\1',
	'gi'
)
WHERE "render" LIKE '%<iconify-icon%';
