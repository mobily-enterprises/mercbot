# Plugins

One folder per integration (docs/architecture.md §3.6, §10). Each `plugin.json`
describes how the integration appears in Connect accounts: its name, its
`categories` (one or two; the first is where it lists, and `category` alone is read
as one), whether it's added (`add`) or signed in to (`connect`), a one-line
description of only what it reaches, its tile's `color` and `icon` (a glyph of
`TILE_GLYPHS` in `src/components/mercbot/appsCatalogue.js`) or its maker's mark
(`logo`, a Simple Icons slug, else `logos/<id>.png`), its `rank` in the owner's order
(which also picks "Recommended for you") and `tier`, the `skills` its `skill.md`
teaches bots (each listed under "What your bots learn", so list one only with its
guide), its `actions` for an app whose actions are built here, and an information
table (`info`: `capabilities`, `developer`, `website`; and `availability` only for an
app that doesn't sign in, since an app that does works it out from its accounts).

An integration people sign in to adds an `oauth` block: its `provider` (one of
those in `packages/integrations/src/server/oauth.js`) and the `scopes` it needs.
Accounts then connect through this copy's own registered app for that provider, or
through the hub this copy is linked to (D-31). Adding a folder is all it
takes to list a new integration; one with no `oauth`, `mcp` or `credentials` block, or with `soon: true`, lists as
Coming soon (`packages/integrations/src/server/catalogue.js`).

An app whose maker hosts its own connection point for AI assistants (a remote MCP
server) adds an `mcp` block instead, and signs in through the general connector
(D-34, `packages/integrations/src/server/connector.js`): its `url`, the action
whose answer names who signed in (`whoami`, its first email address labels the
account), and the actions that tell other people (`sends`, only simulated by a
test copy). `scopes` overrides the access the app asks for, and `env` names this
copy's own registered app in Env (`<ENV>_CLIENT_ID`, `<ENV>_CLIENT_SECRET`) for an
app that doesn't let Mercbot register itself. An app each person reaches at an address of their own has `address` (its
`label` and an `example`) in place of `url`, and the person types it (D-265, `packages/integrations/src/server/connector.js`). Everything else, the sign-in and the
actions, comes from the app. Its `skill.md` is the app's guidance for bots: a
`name:`, `description:` and `source:` head (the maker's documentation it was
written from), then `---` and the guidance.

An app that connects with API credentials someone makes in the app itself, with no sign-in for other apps, adds a
`credentials` block (D-93, `packages/integrations/src/server/credentials.js`): its `kind` (one of the kinds the
integrations package builds, `IntegrationsFeature.js`: `sedna`, `caldav`, `carddav`, `ics` and `email`; and `mcp-key`,
below), `home: true` when the credentials are the whole home's (added,
entered and changed by its owners and admins only), the `button` that opens the form, the `help` that says where to
make them, a `page` link to that place (`{tenant}` is filled from the typed address), and the form's `fields`, each
with an `id`, a `label` and optionally `secret`, `prefix`, `suffix`, `hint`, `optional`, `maxLength`, `choices` (`[{ value,
label, managers? }]`, picked rather than typed), `kind: "link"` (a calendar feed's address) and `advanced` (folded
behind More options until needed). `what` names the credentials in the Information table ("Added; needs your …"),
`test: true` adds a Test button that tries them before saving, and `setup` lists each provider's steps for How to set it
up (`id`, `name`, `steps`, an optional `link` `{ label, url }`, the typed `domains` or address `paths` that pick it, and
`filled` when its servers are filled in), all read by `src/components/mercbot/MercbotCredentialsForm.vue`. Connect accounts
shows the form in place of a sign-in, the kind checks the values with the app before they're saved, and its
`skill.md` is the app's guidance for bots, as above.

An app whose MCP server takes a key instead of a sign-in page adds both its `mcp` block and `credentials: { kind:
"mcp-key", home: false, fields: [{ id: "key", secret: true, … }] }` (D-288): each person pastes the key, which is tried
with the app before it's kept. `"actAs": "email"` in the `mcp` block says the app's keys follow docs/mcp-keys.md
(D-290, JSKIT's MCP endpoint): add a `keyKind` field whose `choices` are `user` (the person's own key, which names
nobody) and `home` (the home's super key, marked `"managers": true`, which names the person whose turn it is in
`Act-As-User`). `"personal": true` makes each person's own account theirs: bots use it only as that person, and only
they enter its key; the home's key acts for everyone without one.

Every integration that reaches a service of its own (`oauth`, `mcp` or `credentials`) declares that service's published
limit for one account in a `limits` block, unless it reaches servers the person names (`servers`: `mail` for IMAP and
SMTP, which has no Request pace; `dav` or `workspace` for a CalDAV, CardDAV or calendar-feed server or a workspace's
address, which publish no limit and are paced at the unknown one) (D-96, `packages/integrations/src/server/appRequests.js`): `requests` in
`seconds`, the `source` that publishes it, and what it `says`. Every request to the app waits its turn in the account's
Request pace, a share of that limit (Gentle a tenth, Normal four tenths, Fast nine tenths); a service that publishes no
number gets a conservative one, and `says` gives the reason. A test refuses an integration without one.
