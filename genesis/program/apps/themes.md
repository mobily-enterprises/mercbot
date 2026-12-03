# Themes

How a home's apps look: a theme from fixed choices (D-35, owner 2026-10-29: apps only, never
Mercbot's own look), and each app's own CSS on top, with complete freedom (owner, 2026-10-30).

## Sources

- Main: `packages/apps/src/shared/theme/index.js`
- `packages/apps/src/server/apps.js`
- `src/components/apps/AppTheme.vue`
- `src/components/apps/AppsLook.vue`
- `src/components/apps/AppDetailsPanel.vue`
- `packages/apps/src/server/appStyle.js`
- `src/components/apps/useAppStyle.js`

## Public contract

- A home's theme (`app_themes`): colour, mode (light, dark, system), font, corners, spacing and a
  logo (PNG, JPEG or WebP data URL up to 200 KB); an app may override colour and spacing
  (`apps.theme`). A colour under 3:1 contrast against the page it's used on is refused, and a theme sent as nothing is
  checked as an empty one, refused in words, never a server error.
- `GET/PUT /api/w/:slug/apps-theme` and `PUT /api/w/:slug/apps/:app/theme` (owners and admins; anyone else 403
  `apps_style_manage_forbidden`, nothing changed).
  App and public pages get the effective theme and draw it through a Vuetify theme and defaults. App Center's Look tab
  says a look that couldn't be read with Try again, never the default look shown as the home's.
- An app's own CSS (owner, 2026-10-30): the definition's `style`, checked when a draft is saved
  (`checkStyle`: parses; only @media, @supports, @container, @keyframes, @font-face, @layer; no
  url() except data:image and fonts.gstatic.com font files, and each quoted address in an image-set() counts as a
  url(); no escape (`\`) outside quoted text, which could spell url(); no expression/javascript:/behavior;
  no selector starting with a combinator; at most 60,000 characters) and served fenced
  (`scopeStyle`: every selector under `[data-app-style="<app id>"]`, `:root`/`html`/`body` meaning
  that area, which gets `contain: paint`; animation and font names prefixed with the app's id).
  The app's area is its navigation and screens (not Mercbot's bar) and, on a public page, the
  whole page; it carries `data-screen`. Parts are `.app-node--<type>`, plus `.x-<name>` for each
  name in a part's `class`, and a text part's size is `.app-text--<size>` (headline, title, body: 22, 18 and 14px on
  Mercbot's type scale, `src/components/apps/AppNode.vue`); dialogs open inside the area.
- The style rail (D-179): every save of an app (`checkStyle(css, { rails: true })`) also refuses a selector naming one of
  the platform's parts (a `.v-…` class), a colour of the app's own (hex, or rgb(), hsl() and the like over numbers rather
  than `var(--v-theme-…)`, outside @keyframes) and `!important`, each refusal saying what to do instead: an app colours
  its own parts from the theme's roles and leaves the platform's parts alone. A public view's style isn't on the rail.

## Proved by

- `tests/server/appsTheme.test.js`
- `tests/server/ownerOnlyRoutes.test.js`
- `tests/server/appStyle.test.js`
