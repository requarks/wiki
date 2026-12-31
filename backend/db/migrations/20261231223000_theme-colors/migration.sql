-- Optional colors of the site's theme: the text and icons on the header and on the sidebar, the links,
-- headings and table headers of page content, the page header, the footer and its text, and the two
-- status colors. Those of the page have a value for the light theme and one for the dark. Null, which
-- has the interface pick the color itself.
--
-- And the color theme of code blocks, which was one for both modes: `codeBlocksTheme` is from here on the
-- light mode's, with `codeBlocksThemeDark` beside it. A site keeps the theme it has in both.
--
-- A data migration because a site's settings are read back from the `config` JSONB column verbatim,
-- so a key added in the code is missing from every site that already exists. Null colors, as on a new
-- site: a page is drawn as before, and so is a header or sidebar white reads better on. A light
-- one, whose white text was hard to read, now gets black.
--
-- What the theme already holds wins, so that running it again changes nothing.
UPDATE "sites"
SET "config" = jsonb_set(
		"config",
		'{theme}',
		'{
			"colorHeaderText": null,
			"colorSidebarText": null,
			"colorLink": null,
			"colorLinkDark": null,
			"colorHeading": null,
			"colorHeadingDark": null,
			"colorTableHeader": null,
			"colorTableHeaderDark": null,
			"colorPageHeader": null,
			"colorPageHeaderDark": null,
			"colorFooter": null,
			"colorFooterDark": null,
			"colorFooterText": null,
			"colorFooterTextDark": null,
			"colorPositive": null,
			"colorNegative": null
		}'::jsonb
		|| jsonb_build_object(
			'codeBlocksThemeDark',
			coalesce("config" #> '{theme,codeBlocksTheme}', '"github-dark"'::jsonb)
		)
		|| coalesce("config" -> 'theme', '{}'::jsonb),
		true
	);
