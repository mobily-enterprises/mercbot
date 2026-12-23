# Writing Mercbot's help centre

Brief for the writers of `help/*.md`. The page set, order and target lengths are in `help/index.json`.

## Write about Mercbot, from Mercbot's own sources
- Every page describes **Mercbot's own** features, names and limits, as they exist now.
- Learn them from this repository only:
  - `genesis/blueprint.md` and `genesis/program/**`: Mercbot's own explanation of every feature
  - `docs/decisions.md`: the design decisions
  - `docs/architecture.md`
  - the code in `packages/` and `src/` when you need to confirm a detail
- **Mercbot only:** never describe another product, and don't learn Mercbot from the web. If a page's
  plan asks for something Mercbot doesn't have, leave it out or reshape the page around what Mercbot does.
- Never invent a feature, price, limit, setting name or button. If you can't confirm something in
  the repository, leave it out.
- The bots' own email addresses and outside chat services (Slack, WhatsApp, Telegram) are not
  available yet. Don't describe them as working; at most, say a feature is "on its way" if
  docs/decisions.md says it's planned. Voice conversations are built: in a chat with one bot, using the
  browser's own speech recognition and speech.

## Format (Markdown)
- The first line is `# <the page title from help/index.json>`.
- Then a one-paragraph introduction.
- Then `## ` sections (they make the page's "on this page" outline), as few as the page's subject needs, with `### `
  inside where useful. Use numbered steps when the reader follows an order, bullet lists for options, and
  tables for limits and states.
- Most pages end with `## Questions` (each question a `### ` heading with a short answer), then
  `## Related pages`, a bullet list of links like `[Bots](/help/bots)` using slugs from `help/index.json`.
- Name things the way the app does (Rooms, People and Bots, a bot's card, Chat details, the sidebar's Apps section,
  Settings, homes), one name for each thing: **room** (Public room, Private room); **private chat** (one person with one
  bot, or two people); **People**; **Recurring tasks** (the umbrella), **routine**, **watch**, **app job**; **BotApp
  Center**, **My BotApps**, **Get BotApps**, **ready-made app** (an app in Get BotApps); **template**, **Mercbot's
  templates**, **your home's templates**; **Connect accounts**, **connected account** (an outside service such as Gmail
  or GitHub); **Home files**, **File storage** (Settings); **Spending**; **the Builder**; **the vault**. Bold a button or
  menu item the first time it's mentioned, and quote its words exactly as the app has them. `tests/server/helpPages.test.js`
  refuses the names these replaced (outside the release notes).
- A way through the menus is each item bold, joined by arrows: **Settings** → **File storage** (written
  `**Settings** → **File storage**`), never `>`, a comma, or the arrow inside one bold run (`**Settings → File storage**`).
- An example address (`ana@example.com`, `shop.example.com`, `https://www.example.com/login`) is code, in backticks,
  even inside a quoted sentence: the help centre turns a bare address into a live link.
- The list of other pages a page ends with is headed `## Related pages`.
- Mercbot is a person's own copy: no sign-in or sign-out, and its AI runs on the provider keys whoever runs the copy
  sets. Don't describe "Mercbot's own AI service", accounts to create, or a computer "in the cloud": the chats'
  computers run where Mercbot runs.
- Links between pages are `/help/<slug>` or `/help/<slug>#<heading id>` (the heading lower-cased, each run
  of other characters a hyphen), never a file name like `views.md`; `tests/server/helpPages.test.js` checks
  every link, and that no page names the chat model that version 0 replaced.
- Plain, friendly, British English. Short sentences. No marketing language. Don't mention other
  products, decisions (D-numbers) or code.
- Aim for the target word count in `help/index.json`; shorter is fine when Mercbot has less to say,
  never pad.

## Check
The help centre (`src/components/help/HelpCentre.vue`) shows every page listed in `help/index.json`
that has a file. `tests/server/helpPages.test.js` checks that each listed page is in `help/` under its exact `# `
title and every page in `help/` is listed, every link between pages, and the Format rules above that can be read off
a page (heading levels, menu paths, example addresses, `## Related pages`, retired names and claims), with the apps'
action counts on `help/computer-and-apps.md`; `tests/server/helpTemplateCounts.test.js` checks the ready-made apps page's counts
against the catalogue, `tests/server/helpCatalogue.test.js` the ready-made sets on `help/homes.md` and the apps' bots on
`help/apps-templates.md`, and `tests/server/helpLimits.test.js` the tables of limits against the modules that keep them.
Run them after changing a page (on Vibe64 through the host's check runner, README's "Check changes"):
`npm test -- tests/server/helpPages.test.js tests/server/helpTemplateCounts.test.js tests/server/helpCatalogue.test.js tests/server/helpLimits.test.js`
