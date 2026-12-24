# Pages

Bots write pages people keep (D-40, D-74): HTML in the bot's Pages folder with Mercbot's look and
blocks, the bot's own look and scripts if it wants, and nothing loaded from outside. A page is shown
sealed off from Mercbot, opened from its card in place of the chat, ticked, versioned with Restore, and
copied as one standalone file. Older Markdown pages
(`.md`) still open and tick as before.

## Sources

- Main: `packages/files/src/server/pages.js`
- `packages/files/src/server/pageDocument.js`
- `packages/files/src/server/pageFiles.js`
- `packages/files/src/server/pageRoutes.js`
- `packages/files/src/server/page-shell/shell.css`
- `packages/files/src/server/page-shell/helper.js`
- `migrations/20261113120000_baseline.cjs`
- `packages/files/src/server/pageHeaders.js`
- `packages/bots/skills/pages.md`
- `src/components/mercbot/pageMessages.js`
- `src/components/mercbot/useOpenPage.js`
- `src/components/mercbot/MercbotPageCard.vue`
- `src/components/mercbot/MercbotPageFrame.vue`
- `src/components/mercbot/MercbotPageView.vue`
- `src/components/mercbot/MercbotPageShare.vue`
- `src/components/mercbot/MercbotPageVersions.vue`
- `src/components/mercbot/MercbotMarkdownPage.vue`
- `migrations/20261123150000_page_versions_by_path.cjs`

## Public contract

The `mercbot.files` capability's `pages` (`createPages`) does everything to a page; the bots' tools
and the files routes call it.

- **Where a page is:** `/files/bot/Pages/<name>.html` (or a Pages folder under `/files/bot` or
  `/files/shared`; `isPagePath`), the bot's folder for everyone, so the page is the home's like every
  file there (D-66). Its own files are in the sibling folder `<name>.files/`. The file carries its key
  (`<meta name="mercbot-page">`), which a save, an edit, a restore and a move keep (`keyOf`).
- **Saving** (`save`, save_page): the bot's HTML becomes a whole document (character set, viewport, title,
  key, `lang`), without frames, plugins, `<base>`, meta refreshes, preloading links or `ping`
  (`withoutForbidden`). `pageFiles.bringIn` copies everything it loads from outside into its folder and
  names the copies: pictures and `srcset`, CSS `url()`s and the files a copied style sheet names, fonts,
  video, sound, tracks and `<script src>` libraries, from public internet addresses only (checked on the
  address connected to, `@local/account/public-address`, and by number), and the chat's own pictures by
  their `/files/…` path. At most 60 files, 10 MB each, 40 MB in all, 10 seconds each (however slowly a
  site sends, redirects included) and a minute in all, 3 redirects; a file is kept only when its content
  type fits where the page uses it. What can't be copied is taken out and listed for the bot. The same
  title saves the same page and keeps its key, and its ticks when the new HTML ticks nothing itself: each item
  ticked before is ticked again by its words, items with the same words matched in order (`carryTicks`).
- **Changed with a command:** a page file the bot's command line changed is saved again the same way
  (`edited`), as an edit with its own card (`botTools.js`).
- **Versions:** every save, edit and restore whose result differs is a `page_versions` row with the whole
  document; `versions` lists them a page of 50 at a time, newest first, each numbered from 1, the oldest kept, with `more`
  while older ones follow (`before`, the last one shown, reads the next page; amended 2026-12-11: it was the newest 50
  alone), and `restore` writes an earlier one back as the newest,
  keeping the current key, by the person who asked. A page in a bot's folder has that bot's versions; one in the
  home's folder (`/files/shared`) is any bot's, so its versions are the page's, whichever bot saved them or is named in
  the route (2026-12-11).
- **Shown sealed** (`frame`, `serve`): the viewer gets `/api/pages/<token>/<name>.html`, where the token
  is the home, bot and path, and the page's key when it has one (it then answers only while the file is still the page
  carrying that key: another page put at its path, or the page gone, is the same 404), good for an hour, and each `GET frame` the viewer makes, which only someone in the page's home may ask for, gives a new one good for another (D-74 amended 2026-12-23), signed with an HMAC under a key derived from
  `AUTH_LOCAL_SESSION_SECRET` (on a development or test server without it, the secret JSKIT's sign-in keeps in its store folder), so every server checks it (D-15). The address answers only the page and
  the files of its folder (`partOf`); anything else is the same 404. One client address takes 600 requests a minute
  there (route `rateLimit`, each server its own count), then 429. The page gets Mercbot's shell first
  (its look, `page-shell/shell.css`, and the helper, `page-shell/helper.js`), with each checklist item
  numbered (`data-tick`) and each link card's domain. `pageHeaders` (`pageHeaders.js`) seals it: a policy allowing only
  `'self'` files and inline styles and scripts, `connect-src`, `form-action`, frames, workers, objects
  and `base-uri` all `'none'`, `frame-ancestors 'self'`, `sandbox allow-scripts`, no referrer, devices off
  and no caching.
- **The helper** makes tabs switch and gives checklists switches, a counter and Reset, which acts at once and is
  Undo for 8 seconds after (D-236). Tab reaches the tab shown
  (the others are out of the Tab order), Left and Right move to the one before or after, round the ends, Home and End
  to the first and last, and each tab names the panel it shows. A checklist switch takes a 48 px touch and, under
  reduced motion, changes at once. It sends the
  page around it `{mercbotPage: 1, kind}` messages: first `line`, handing over one end of a `MessageChannel` before
  the page's own scripts run, so only the helper holds the other; then `height` and `ticks` (`[{tick, done}]`) to the
  window, and over its line `pressed` (each trusted click or key in the page, which no script can make), `link` (a
  clicked web link) and `open-app` (`<a class="app" data-app data-screen data-…>` or `mercbot.openApp`). It keeps its
  own copies of what it calls, so the page's scripts, run after it, can't reach its end.
- **Ticks** (`tick`) are saved into the file as the item's `data-done`, written only while the file is as
  the tick read it: a save landing meanwhile gets the tick, and a page deleted meanwhile stays deleted. A tick refused
  on an older Markdown page (`MercbotMarkdownPage.vue`) unticks and says so in the server's words, else "That tick
  didn't save. Try again."; its items are named by their plain words ("Done: Buy milk"), its boxes are only the page's
  own items (each read marks them with a random word, so a box's mark written in the page stays words, in a link's
  title or its text), and lines in a document's
  shape show until its text comes, a page that can't be shown saying why in the server's words, else "This page can't
  be shown right now. Try again in a moment.".
- **Opened on its own** (`serveOnItsOwn`, `keyOf`), for a feature that opens a page outside its viewer by
  an address it made itself: the page and the files of its folder (`partOf`, no `.js`) without any script
  (`withoutScripts`, `pageDocument.js`: no script elements, event handler attributes, script addresses or targets, nor
  an SVG animation's `to`, `from`, `by` or `values` that would set a script address; and a policy of `script-src 'none'`, `sandbox`, `frame-ancestors 'none'`), only while
  the file still carries the key it is given; anything else is the same 404. `keyOf` reads the page's key
  (null when there's no page), and with `give` gives an older page without one a key, written into its
  file. The request log names a page's address without its token (`server/lib/loggerOptions.js`: under
  `/api`, the long base64url part after a `pages/` folder, with its seal).
- **Moved or deleted** through the file routes, the bot's `move_file` or the Library's Delete, a page's
  versions follow it, or go (`pathChanged`, or `pathsChanged` for a folder's pages at once: one read, one patch and one delete of
  `page_versions` however many; in the home's own context), so a later page at the same path has none. A page moved
  into a bot's folder, by a plain move in that bot's place or Move to…, is that bot's (`toBotId`), its versions with it,
  so another bot's own page at that path never lists or restores them; then whatever
  else follows pages (`follow`, the home's website D-84 among them) is told once per move, with
  `{ homeId, botId, toBotId, moves: [{ from, to }] }`.
- **Standalone copy** (`standalone`, keep_page_copy and the viewer's download): the page with its shell
  and helper and the files of its own folder it names inlined as data, under a meta policy that loads nothing: each
  up to a page file's 10 MB (a larger one is left out), and past the 40 MB a page carries in all the copy is refused
  (413 `files_page_too_big`, saying so).

Routes, for people in the home, under the bot whose folder holds the page
(`/api/w/:workspaceSlug/bots/:botId/pages`; a page is an `.html` file in a `Pages` folder of `/files/bot` or
`/files/shared`, `isPagePath`, else 404 `files_page_not_found`; a Private chat's page waits in `/files/chat/Pages`
until a person makes it one, `genesis/program/bots/bot-tools.md`): `GET frame?path=`, `POST ticks {path, items}` (up to 500),
`GET versions?path=&before=` (400 `files_page_before_invalid` for a `before` that isn't an id), `POST restore {path, versionId}` and `GET copy?path=` (an attachment). The
page-only address carries no session.

## The page in the app

- `MercbotPageCard.vue`: the chat's card, a live look at the page's top (`MercbotPageFrame` in preview,
  loaded once in sight and never answered) with a footer; the whole card opens the page.
- `useOpenPage.js`: the open page is in the address, `?page=<path>&pageBot=<bot>` (and `pageChat` for an older
  Markdown page in a chat's folder), so it survives a reload; opening another chat closes it. The
  card, a reply's inline link to the page's path (`richText.js`, `data-page`), the Library and search
  open it. A link naming a page without its folder (`Pages/plan.html`, as replies saved before a link's target kept its
  whole path hold it, `data-page-name`) opens the chat's newest page card ending in it, or a private chat's page waiting
  on its Share it card, else the bot's `/files/bot/<name>` (`pageNamed`); it never opens as an address of the app's.
- `MercbotPageView.vue` replaces the chat (the chat stays where it was, hidden, under it; the composer
  stays): Close, the title, Share and a ⋯ menu with Versions (a page at a time, Older versions adding the next, each row "Version N · who") and Download a copy. A
  Restore in Versions asks "Restore version N?" first, as a view's does, and is sent once, saying Restoring… while the others wait; a doorway's app that can't open, or Share's refused read (in the
  server's words), is said as an error. A new card of the same
  page reloads it. On a phone the shell's chats menu button gives way to its Close (`MercbotShell.vue`).
- `MercbotPageFrame.vue` frames the page with `sandbox="allow-scripts"`, `credentialless`, no referrer and
  no devices, and takes a message only from its own frame, from origin `"null"`, of a shape
  `pageMessages.readPageMessage` accepts. It takes the helper's line once for each frame (a document the page then
  loads in its frame gets none), and a link or an app only over that line, within 5 seconds of the helper's `pressed`,
  with the frame focused and `navigator.userActivation` still active. The click on the card that opened the page is
  no press in it, so a page whose script takes the focus as it loads and asks for a link or an app opens nothing.
  Links open in a new tab without an opener.
- The doorway (`pageMessages.doorwayLocation`): only an app or view on the home's list (`GET apps`, what
  everyone in the home may open, D-66), on the screen named if it has it (else its first), with only
  that screen's parameters; it opens in the app's own view.

## Owned data

- `page_versions`: every version of every page, by home, bot and path, with its key, kind and whole
  document; read by home, bot and path (`ix_page_versions_page`), or by home and path for a page in the home's own
  folder, which is any bot's (`ix_page_versions_path`): its versions, newest version and Restore, and a move, which
  reads only its pages' versions.

## Proved by

- `tests/server/pageVersionsPages.integration.test.js`
- `tests/client/pageVersionsOlder.vitest.js`
- `tests/server/pages.test.js`
- `tests/server/pages.integration.test.js`
- `tests/client/pages.vitest.js`
- `tests/client/outsideMarkup.vitest.js`
- `tests/e2e/pages.spec.ts`
