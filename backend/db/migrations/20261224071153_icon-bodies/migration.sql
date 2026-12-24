-- An icon's body is held to an allowlist as it arrives from upstream (`sanitizeIconBody` in
-- helpers/images.ts), and is trusted as stored from then on.
--
-- It used to be matched against a list of what is dangerous, which markup spelled another way got
-- past -- `<animate/onbegin=...>`, `dur="1s"onbegin=...`, an encoded `javascript:` -- and an icon is
-- drawn into pages after they are sanitized, so what got past ran for every reader. This deletes the
-- stored icons that are not plainly a drawing. An icon is fetched again, through the allowlist, the
-- next time it is asked for.
--
-- The first condition takes out every tag that is an element an icon may have with nothing but quoted
-- attributes, none of them a handler, and refuses the row if anything is left. That is stricter than
-- the allowlist (no text, comments or entities), so an icon it would have accepted can go too and come
-- back; nothing it would have refused stays. The second is what those attributes may not say: a
-- reference to anything outside the icon, or an animation of one. Only rows that fail are deleted, so
-- running it again changes nothing.
--
-- The disk cache, which is read before these rows, is dropped by each instance as it boots
-- (`DISK_CACHE_GENERATION` in models/icons.ts).
DELETE FROM "icons"
WHERE regexp_replace(
		"body",
		'</?(?:animate|animateMotion|animateTransform|circle|clipPath|defs|ellipse|fe[A-Z][A-Za-z]*|filter|g|line|linearGradient|marker|mask|mpath|path|pattern|polygon|polyline|radialGradient|rect|set|stop|svg|switch|symbol|text|textPath|tspan|use)(?:\s+(?![oO][nN])[A-Za-z][A-Za-z0-9:-]*="[^"<>&\\]*")*\s*/?>',
		'',
		'g'
	) ~ '\S'
	OR "body" ~* '<feImage|href="(?!\s*#)|attributeName="[^"]*href|url\((?!\s*''?\s*#)|(?:image|image-set|src)\(';
