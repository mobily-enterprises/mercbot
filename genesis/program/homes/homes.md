# Homes

Homes (D-36): everything belongs to a home, even with one person in it. Homes are JSKIT workspaces; Mercbot adds the
first home's name and the person's homes on screen. Nobody is invited into a home here: JSKIT serves no invitation
routes (`config/public.js`), and a copy built on Mercbot that serves many people turns them on in
`config/extensions.js` and brings its own invitation email, people screen and removal checks.

## Sources

- Main: `packages/homes/src/server/HomesFeature.js`
- `packages/homes/src/server/HomeChangesFeature.js`
- `src/components/mercbot/MercbotShell.vue`
- `src/components/mercbot/useTeam.js`
- `src/components/mercbot/MercbotNewHomeDialog.vue`
- `src/components/mercbot/MercbotFirstHome.vue`
- `src/components/mercbot/MercbotHomeAddress.vue`
- `src/components/mercbot/homeAddress.js`
- `packages/homes/src/server/HomeAddressesFeature.js`
- `packages/homes/src/server/homeAddressRoutes.js`
- `packages/homes/src/server/firstHomeName.js`
- `packages/homes/src/server/homeCreated.js`
- `packages/homes/package.json`
- `packages/homes/src/server/personName.js`
- `packages/homes/src/server/homeOf.js`
- `packages/homes/src/server/HomeTonesFeature.js`
- `packages/homes/src/server/homeTones.js`
- `packages/homes/src/server/homeToneRoutes.js`
- `packages/homes/src/server/tableResources.js`
- `packages/homes/src/shared/tones.js`
- `migrations/20270118120000_home_tones.cjs`
- `config/public.js`
- `config/extensions.js`
- `config/roles.js`
- `config/server.js`
- `server/lib/contentPolicy.js`
- `src/components/mercbot/homesApi.js`
- `src/components/mercbot/MercbotHomeName.vue`
- `src/components/mercbot/MercbotHomeTone.vue`
- `src/components/mercbot/homeTone.js`
- `src/components/mercbot/MercbotHomeSwitcher.vue`
- `src/components/mercbot/MercbotHomeInvitations.vue`
- `src/components/mercbot/useChatEvents.js`

## Public contract

- **First home (D-295):** nobody gets a home made for them (`config/public.js` turns JSKIT's personal workspace off).
  With no home, Mercbot's main address (`src/pages/index.vue`) shows `MercbotFirstHome.vue`: the person's own name,
  where they are (their country and preferred currency, `genesis/program/application/home.md`), how they use Mercbot
  unless this device has answered, then the home's name, which can be renamed, and its address
  (`MercbotHomeAddress.vue`: shown whole as JSKIT keeps it, `homeAddress.js` `toHomeSlug`, with "**This address can't be
  changed later.**" in bold beside the warning icon); Create home saves a changed name, then the country and the
  currency, then makes the home there, where they're the owner, and goes in. Anyone can create more homes: New home (the home switcher,
  `MercbotNewHomeDialog.vue`) asks the name and the address, which follows the name until the person types their own,
  with the same warning. Either refuses in place an empty address, one of the person's homes' (`homeSlugProblem`), and
  one any home has (`GET /api/home-addresses/:slug`, `HomeAddressesFeature`: `{ slug, free }`, read with JSKIT's
  `listSlugsIn`, a deleted home's included, for anyone signed in): "Another home has this address: choose another.";
  should two take the same one at once, JSKIT's "-2" is said with the address the home got. Create home, sent once and
  pending while the home is made, makes it (a refusal says the server's words, else "That home couldn't be made. Try
  again.") and opens it on the person's welcome chat (`genesis/program/bots/onboarding.md`). Nothing changes an address.
- **What a home gets as it's made:** Mercbot gives JSKIT's one `workspaces.workspace-created-participant`
  (`HomesFeature`, `homeCreated.js`), which JSKIT runs inside the creation's transaction once the home, its owner's
  membership and its settings are written; a step that throws undoes the creation. Each feature that writes something
  for a new home adds its step through `mercbot.home-created` (`{ step(work) }`, each run in turn as
  `work({ workspace, owner }, options)`, the options joining that transaction): the apps give the home its owner's
  preferred currency (`genesis/program/apps/data.md`), and a copy built on Mercbot adds its own there, since JSKIT
  takes one participant alone.
- **Renaming (D-103):** a home's owners and admins rename it in Settings → General (`MercbotHomeName.vue`), on JSKIT's
  own `PATCH /api/w/<home>` (`workspace.workspaces.update`, which needs `workspace.settings.update`): a member is
  refused 403, someone outside the home 404, as JSKIT answers any workspace they aren't in (as one that isn't there),
  and an empty name or one over 160 characters 400 (`homesApi.js` `HOME_NAME_MAX`, `homeNameProblem`). Save is pending while it saves, and sent once. `rename` keeps the name the server answered in the list of homes, so the sidebar
  and the switcher show it at once; JSKIT reports the change, so everyone else in the home gets `home-changed` (Live
  changes). Signing in again never renames a first home.
- **Tone:** how a home's bots talk, one of five levels (`homeTone.js` `TONES`: Serious, Serious but balanced, Neutral,
  Slightly playful, Very playful), Neutral by default. Settings → General shows it under Tone, after Home
  (`MercbotHomeTone.vue`), from `GET /api/w/<home>/home-tone` (`{ tone, canChange }`): for the home's owners a radio
  group named by that title, each level with what it means and Neutral marked "Default", kept as soon as one is chosen
  (`PATCH …/home-tone {tone}`); while it saves the group is read-only and busy with "Saving…", and a choice meanwhile
  sends nothing; a refusal (403 `homes_tone_forbidden`, 400 `homes_tone_invalid`) shows the server's words under it,
  the level before still chosen. Everyone else reads the level and "Only the home's owners change it." Both say "Chats
  inside apps stay calm: never more playful than Neutral." The tone read is shared on the page (`useHomeTone`), so a
  bot's card names the home's level as Settings changes it (`genesis/program/bots/team.md`).
- **Tone, on the server (D-276):** `HomeTonesFeature` owns `home_tones` (one row a home, `workspace_id` unique, the
  level checked; no row is Neutral) and provides `mercbot.homes.tones` (`homeTone(options)`, `changeHomeTone(tone,
  options)`). `GET /api/w/<home>/home-tone` answers `{ tone, canChange }` to anyone in the home, `canChange` for its
  owners only; `PATCH` with `{ tone }` answers `{ tone }` for an owner, 403 `homes_tone_forbidden` ("Only the home's
  owners can change its tone.") for an admin or member, 400 `homes_tone_invalid` naming the five for any other level,
  and someone outside the home gets JSKIT's 404, as for any home they aren't in. Owners are whoever holds
  `homes.tone.change` (`tones.js mayChangeTone`), a custom permission only the owner's `*` grants (`config/roles.js`).
  `tones.js` holds the five levels, their names and the one fixed text each (each ending: "This is for your chat
  replies only: anything you write that is kept or sent (app records, files, pages, documents, emails, messages to
  other people, drafts, cards) stays plain unless the person asks for a style."), a bot's effective tone (its own,
  else the home's) and a turn's (in a chat inside an app, never more playful than Neutral), which every chat turn's
  state note says (`genesis/program/bots/turns.md`).
- **People's names:** where the others in a home see someone (who added a home's
  account, who wrote in a chat, who made a bot, a template's maker), they're named by their display name, else their
  email's first part; a chat keeps the name someone wrote under once they've left (R2).
- **Roles:** owner (one per home, can't be changed or removed), admin and member, as `config/roles.js` names them;
  the home switcher shows each home's role.
- **Invitations off:** `workspaceInvitations` is off, so JSKIT serves none of `/api/w/<home>/invites` or
  `/api/workspace/invitations/*` (404); a home's people (`/api/w/<home>/members`) and roles stay readable to its
  people. JSKIT still asks how long an invitation would last (`workspaceMembers.defaults.inviteExpiresInMs`).
- **Invitations in the app (a copy with them on):** the home switcher lists each home that invited the signed-in
  person (JSKIT's `GET /api/workspace/invitations/pending`, `homesApi.js` `useInvitations`) at the top of Your homes,
  with its role, Reject and Accept (named for the home, sent once on `POST /api/workspace/invitations/redeem` with the
  invitation's token; a refusal shows the server's words under it). Accept joins with the invited role and opens that
  home; Reject declines it (the invitation reads `declined`, apart from one the home withdrew, `revoked`). Only an
  account that confirmed its address is listed its invitations or may answer them; another holding the address gets
  another account's refusal. One past its expiry is no longer listed. Until each is answered a dot sits on the switcher's tile (expanded and rail) and on a phone's
  drawer button, and a line names the home ("Tom's home invited you", "2 homes invited you") at the top of the
  menu and in both buttons' accessible names or descriptions; never a popup. Accepting by the invitation's link comes to
  the same: the list is the server's. With invitations off nothing is read or shown.
- **Configuration extension:** `config/extensions.js`, empty here, is merged last into `config/public.js`,
  objects key by key, anything else replaced. A copy built on Mercbot replaces it whole.
- **Content policy (D-266):** staging and production enforce `config/server.js`'s policy, Mercbot's own scripts and
  frames only. A copy that shows another service, such as a human check, adds its https origins in
  `config/extensions.js` (`contentPolicy: { scriptAndFrameSources: ["https://challenges.cloudflare.com"] }`, `[]` in
  Mercbot): each goes into `script-src` and, beside `'self'`, into `frame-src`; an API its pages' scripts call goes in
  `connectSources` (`["https://api.example.com"]`, `[]` in Mercbot), into `connect-src` beside `'self'` (D-266, amended
  2026-12-07; `server/lib/contentPolicy.js` `withContentSources`), and nothing else changes. A source that isn't an
  https origin and nothing more (http, a wildcard, a path, a keyword such as `'unsafe-inline'`), or sources that aren't
  a list, stop the start, saying how to write one. Every answer carries a `Permissions-Policy` that leaves the camera
  and microphone to Mercbot's own pages (photos, dictation) and turns off location, motion sensors, USB, serial, HID,
  MIDI and screen capture; staging and production add `X-Frame-Options: SAMEORIGIN` beside the policy, for browsers
  that don't read its frame-ancestors. JSKIT sets them as each request arrives, so an event stream its route takes over
  carries them too (`tests/server/securityHeaders.test.js`).
- **People in a home:** `homesApi.js` reads a home's whole list of people (JSKIT answers a page at a time; the page
  reads every page, 100 at a time, `peopleApi.members`) for the sidebar's People, Invite and Chat details
  (`useTeam.js`), read again when its people change (`homeChanges`), and offers the parts a copy's own people screen
  builds on (`homeRoute`, `homeList`, `sendJsonApi`, `readJsonApi`, `attributesOf`). When a home's people change, the
  bots seat whoever joined in the home's everyone chat and take whoever left out of every chat
  (`genesis/program/bots/chats.md`).
- **No mail:** Mercbot sends no email of its own (a person's own copy invites and registers nobody) and keeps no
  outbox. A copy built on Mercbot that sends email brings its own
  mail delivery.
- **Live changes:** when a home's people or its name change, everyone with a
  membership row in it (including someone just removed) gets a `home-changed`
  notice on their bot events stream, from any server. A page open in that home
  starts again if the person's own role changed or they were removed (then it
  shows the not-yours card); otherwise the home list refreshes. In a copy with invitations on, when an invitation is
  made, withdrawn, accepted or refused (JSKIT's named events `workspace.invitations.received.changed` and
  `workspace.invitations.pending.changed`), the account it was sent to (found by its email as JSKIT finds an invitation's
  recipient, `inviteRecipientUserIds`; nobody before that address has an account), and nobody else, gets an
  `invitations` notice the same way; its open pages read their invitations again, so the switcher's dot comes and goes
  without the menu being opened.
- **Isolation:** every bot, file and computer route is under `/api/w/<home>/`,
  and a request for something in another home answers not found.

## Proved by

- `tests/server/homeRename.integration.test.js`
- `tests/server/homeTones.integration.test.js`
- `tests/server/toneChatOnly.test.js`
- `tests/client/homeName.vitest.js`
- `tests/client/homePeople.vitest.js`
- `tests/client/homeInvitations.vitest.js`
- `tests/server/homeInvitationNews.integration.test.js`
- `tests/server/homeInvitationsInApp.integration.test.js`
- `tests/e2e/home-rename.spec.ts`
- `tests/e2e/new-home.spec.ts`
- `tests/client/firstHome.vitest.js`
- `tests/server/appsHomeCurrency.integration.test.js`
- `tests/client/startPage.vitest.js`
- `tests/server/homeAddressRoutes.test.js`
- `tests/server/homes.integration.test.js`
- `tests/server/contentPolicy.test.js`
- `tests/server/securityHeaders.test.js`
