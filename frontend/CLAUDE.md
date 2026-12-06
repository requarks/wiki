# `frontend/`

Vue 3 on plain Vite. `src/main.js` wires it up manually: router → pinia store → `boot/*`
initializers → mount. There is no UI framework: `src/components/shared/` is the component library
(every component is `W*`, used in templates as `<w-btn>`, `<w-input>`, …), registered globally by
`boot/components.js` and styled with Tailwind.

- `src/boot/` — one-time app initializers: `api.js` (creates the `ky` client, exposed
  as the `API_CLIENT` global), `components.js` (global components), `eventbus.js` (`EVENT_BUS` global,
  mitt), `externals.js`, `i18n.js`, `iconify.js` (points Iconify at this instance's `/_icons`),
  `monaco.js`, `temporal.js` (conditionally polyfills `Temporal`, awaited before anything else in
  `main.js`).
- `src/router/` — `index.js` (router factory) and `routes.js` (the full route table; page components
  are lazily imported).
- `src/layouts/` — `MainLayout`, `AdminLayout`, `AuthLayout`, `ProfileLayout`.
- `src/pages/` — route-level views. `Admin*.vue` are the admin area, `Profile*.vue` the user profile.
- `src/components/` — everything else: dialogs (`*Dialog.vue`), full-screen overlays
  (`*Overlay.vue`), editors (`Editor*.vue`), nav/tree components.
- `src/stores/` — Pinia stores (`site`, `user`, `page`, `editor`, `admin`, `common`, `flags`).
  `stores/index.js` creates the pinia instance and injects `router` into every store.
- `src/renderers/` — page content rendering pipeline: `markdown.js` plus `modules/` (katex, kroki,
  plantuml, markdown-it plugins).
- `src/css/` — `tailwind.css` (theme tokens, utilities and the shared component classes) plus SCSS:
  `_theme.scss` (brand colours) and `_palette.scss` (the Material ramp the older stylesheets use).
  Both are injected into every SFC by `css.preprocessorOptions.scss.additionalData` in
  `vite.config.js`, which is why templates can write bare `$primary` / `$grey-4`.
- `src/helpers/`, `src/assets/`, `public/`, `index.html`.

Path alias `@` → `frontend/src` (defined in `vite.config.js`; `jsconfig.json` mirrors it for the IDE).

Dev server runs on **3001** and proxies `/_api`, `/_blocks`, `/_icons`, `/_site`, `/_thumb`, `/_user`
to the backend on **3000**, so the backend must be running too.

## Frontend patterns

- **Templates are plain HTML.** A handful of pre-3.x leftovers are still `<template lang="pug">` —
  check the file you're editing rather than assuming.
- **UI components come from `components/shared/`**, registered globally, so `<w-btn>` / `<w-input>` /
  `<w-icon>` need no import. Each one is scoped to how this app actually uses it rather than to the
  full API of the framework component it replaced; the header comment in each file says where they
  differ. Add a prop there rather than reaching around it.
- **A panel that is dark in both themes is a `.w-dark-surface`.** Dark mode is the `body--dark` class
  on `<body>`, and the `dark:` variant keys off it — so a dark panel in light mode (the image editor's
  sidebar) would otherwise get light controls. Everything inside a `.w-dark-surface` renders as in dark
  mode regardless of the app theme: the variant matches it (`tailwind.css`), and every
  `body.body--dark` rule — there, in the shared components' `:global(...)` styles, and `.card-header`
  in `_base.scss` — has a `.w-dark-surface` twin. **A new dark-mode rule needs its twin too**, or that control renders light on
  the dark panel. A `WMenu` with `dark` is one, so a menu opened from such a panel passes `dark`.
- HTTP calls go through the `ky` client, reachable as the `API_CLIENT` global (declared in the oxlint
  config, so no import needed) — e.g. `await API_CLIENT.get('sites').json()`. It handles the `/_api`
  prefix; authentication is the session cookie, sent with every request.
  ky gives up on a request after **10 seconds** unless told otherwise, so a request whose body is a
  file the user picked passes `timeout: false` — on a slow uplink a few megabytes takes longer than
  that, and the upload fails with "Request timed out" while the server is still happily receiving it.
- **A plural message with named values is `t(key, named, count)`, never `t(key, count, named)`.**
  With the number second, vue-i18n reads the object as *options* and drops every named value
  silently — only `{count}` and `{n}` still render, because a plural call supplies those itself. So
  `t('x', n, { count: n })` happens to work and `t('x', n, { bytes, sizes })` renders blanks.
- Cross-component messaging uses the `EVENT_BUS` global (mitt).
- State lives in Pinia option stores. For utilities and dates use `es-toolkit` and `Temporal` — see
  [Utilities and dates](../CLAUDE.md#utilities-and-dates).

## Patched dependencies

`patches/` holds fixes to installed packages, applied by `patch-package` on every install
(`postinstall`). **Read [patches/README.md](./patches/README.md) before upgrading a package that has a
patch there** — currently `y-prosemirror`. The install deliberately stops when a patch does not match
the installed version, and the README says what each patch fixes, how to carry it to a new release and
how to tell when it is no longer needed. Never fix a dependency by editing `node_modules` by hand; add
a patch, and a section to that README for it.
