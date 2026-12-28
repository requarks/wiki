---
paths:
  - "backend/api/banners.ts"
  - "backend/api/schemas/banner.ts"
  - "backend/models/banners.ts"
  - "frontend/src/pages/AdminBanners.vue"
  - "frontend/src/components/BannerEditDialog.vue"
  - "frontend/src/components/PageBanner.vue"
---

# Banners

A title, a markdown description, an icon and a color, shown at the top of every page carrying **all** of
the banner's tags. Set per site in **Admin → Banners** (`manage:sites`). Not the site-wide banner
(Admin → General, `SiteBanner.vue`), nor what a lifecycle rule puts on one page
(`PageLifecycleBanner.vue`); a page can have all three.

- **Nothing is stored on the page.** `toPage` in `models/pages.ts` matches the page's tags against the
  site's banners and answers them as `banners`, so every answer carrying a page has them — a save that
  changes the tags included. A page locked by a password has none until it is unlocked.
- **Tags are compared regardless of case** (`carriesAllTags` in `helpers/tags.ts`), as page rules do.
  A banner does not follow a tag that is renamed or deleted: the Tags screen warns about it
  (`siteReferences` in `models/tags.ts`).
- **Every site's banners are held in memory**, since every page read asks. A change goes through
  `reloadCacheEverywhere`, whose `reloadBanners` event the other instances answer.
- **A page matching several shows them all**, by title, under a lifecycle rule's banner.
- **A banner can be switched off** (`isEnabled`), from its row in the list only: it is then on no page,
  and not among the references the Tags screen warns about, as for an approval rule.
- **The color is a name from `PAGE_ICON_COLORS`**, drawn by `bannerColorClass`
  (`helpers/pageIconColors.js`): text and a faint background of the same hue. The class names
  are written out in full there because Tailwind only emits what it finds literally.
- **The description is rendered in the browser** by `helpers/bannerMarkdown.js`, with raw HTML off.
- **Drawn in two places**: over the article in `pages/Index.vue`, and in `PageBase.vue`, since a base
  takes the place of the article column.
