---
paths:
  - "backend/helpers/contentFixes.ts"
  - "backend/models/contentFixes.ts"
  - "frontend/src/components/CheckFixContentOverlay.vue"
  - "blocks/block-kroki/component.js"
---

# Check and Fix Content

An admin utility (**Utilities → Maintenance**) that sweeps one site's pages and rewrites what an older
wiki left in them. Eight fixes, all off until ticked; every one but `tags` applies to markdown and
visual pages only:

| Key | What it does |
| --- | ------------ |
| `tags` | Every tag in kebab-case (`normalizeTag`): lowercase, every run of non-letter/number characters one hyphen. Camel case is NOT split — `OAuth` is `oauth`. Duplicates merge |
| `drawio` | ```` ```diagram ```` (base64 of 2.x's SVG export) → `::block-drawio` holding the `mxfile` from the SVG's `content` attribute |
| `katex` | `$$ … $$` → `::block-katex` around a ```` ```latex ```` fence; `$…$` → `` $`…`$ ``. What counts as math is exactly what 2.x's KaTeX renderer counted (no space inside the `$`, no digit after the closing one), so `$5 and $10` stays text |
| `kroki` | ```` ```kroki ```` with the language on its first line → `::block-kroki{type=…}`. Only a type `block-kroki` draws (`KROKI_TYPES` mirrors its `TYPES`, `dot` → `graphviz`): it draws anything else as Graphviz |
| `mermaid` | ```` ```mermaid ```` → the same fence inside `::block-diagram` |
| `plantuml` | ```` ```plantuml ```` → `::block-plantuml`, adding the `@startuml`/`@enduml` 2.x wrapped every source in unless it opens with an `@start…` line of its own |
| `admonitions` | A blockquote with `{.is-info}` (etc.) on the line after → `> [!NOTE]` (etc.) |
| `tabsets` | A heading with `{.tabset}` and the headings one level below → `:::block-tabs` / `::block-tab{label=…}`. The tabset heading is dropped, as 2.x never showed it |

**Each fix recognises what 2.x's own renderer recognised, and nothing looser** — its source is in the
`v2.5.x` tags of the upstream repository, under `server/modules/rendering/`. ```` ```kroki ```` and
```` ```plantuml ```` are three backticks exactly, as 2.x matched the opening line as a string; the
text after the language on that line was the picture's alt text and becomes the block's `caption`. A
fence already preceded by a `::block-…` line is a 3.x block and is left alone, which is also what makes
a second run change nothing.

**What a fix does is decided in `helpers/contentFixes.ts` and nowhere else** — pure functions, applied
in `CONTENT_FIXES` order — every fix that makes a block before `tabsets`, which fences a tab longer
than any block inside it. The browser never sends content: `preview` hands it the fixed source to
render, and the save (`PUT /system/content-fixes/:pageId`) applies the fixes again to the page as it
stands, refusing with 409 when the source hash no longer matches what the render was made from. So a
fix has to be deterministic, and has to skip anything inside a fenced code block.

**Rendering is the browser's**, as for Rerender All Pages, because the markdown renderer is in the
frontend. The render is sanitized against `rendering.inheritedPermissions(page.render)`, passed to
`updatePage` as `renderPermissions` — never the administrator's own permissions, which would bring
back every embed the sanitizer once stripped from the page. That trusts the render to speak for the
source beside it, which `updatePage` keeps true: a save of source without HTML narrows the old render
to what its author may embed (`rendering.narrowRender`).

**A save is an ordinary `updatePage`**: a version attributed to whoever ran it, with a reason for
change in the site's PRIMARY language listing what was done to that page, under the `bulk`
notification origin (watchers hear about their page, nothing else fires). Locked pages are skipped.

**One run is one storage batch.** The start route hands out a `runId`; every save runs inside
`storage.inBatch(runId, …)`, and the git target commits a batch as a single commit — see
[Storage targets](storage.md).

**Tag rules are not rewritten.** A page rule matches tags case-insensitively but otherwise exactly,
so normalizing `internal docs` to `internal-docs` stops a rule written for it from matching — a DENY
rule that stops matching opens pages up. The start route lists every such rule on the site
(`tagRuleConflicts`) and the overlay logs each as a warning before anything is saved.
