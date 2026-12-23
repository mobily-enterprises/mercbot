# Connected apps, bots and pictures for scripts

Lets an app's scripts use the home's connected apps directly, with no AI between, and hand work to a bot or ask for a
picture (D-136), as the person using the app, under the same rules as the bots, only where the home's owners and
admins allowed it, and never in a public app.

## Sources

- Main: `packages/apps/src/server/scriptConnected.js`
- `packages/apps/src/server/scriptMail.js`
- `packages/apps/src/server/scriptAi.js`
- `packages/apps/src/server/appConnectedAccess.js`
- `packages/apps/src/server/appJobs.js`
- `src/components/apps/AppFrame.vue`
- `migrations/20261201120000_apps_connected_access.cjs`
- `migrations/20261202120000_app_connected_confirms.cjs`
- `migrations/20261203120000_app_jobs_ai.cjs`

## Public contract

- Access per app: `apps.connected_access`, plugin ids and `"ai"` (bots and pictures), set only by owners and admins
  (`PUT /api/w/:slug/apps/:app/connected-access` `{ apps }`, 403 `apps_connected_manage_forbidden` checked first, 400
  `apps_connected_unknown` for an id the shared layer doesn't know), shown with the home's connected apps in the Logic
  tab (`GET …/apps/:app/scripts` answers `connected: { allowed, choices, isPublic }`), each change audited. An app with
  any is never public and a public app gets none (409 `apps_connected_public` both ways; `ck_apps_connected_internal` in
  the database).
- `connected.actions()` and `connected.run(app, action, input, account?)` for `action` and `job` scripts
  (`hostFor`; never `source`, refused when saved, D-136 amended 2026-12-02), through the bots' `mercbot.app-connected` (apps' late requirement): as the member in the call, or for a
  job `app_scripts.runs_as_user_id` (set from the call's person when a job is saved or turned on, cleared by
  `scripts.forgetPerson` when the bots see them leave); refused for a visitor, an app not allowed (saying the home's
  owners and admins allow it in the app's Logic tab), a job with no person,
  past 5 calls a run and an answer over 1 MB. A button (`"button"`) may change; everything else reads (`"read"`). A
  draft's preview pretends a change (`{ simulated: true }`, listed with its pretended effects). The input meets the
  tool's own checks first, as a model's call does (`apps_connected_input_invalid`, "Gmail's mail_drafts.create doesn't
  take that input: to.0: Invalid email address.", nothing asked of the app), and no mailbox is the person's own to a
  script: its mail and Sedna reads hide sign-in codes and links, the presser's own mailbox included, and its forward of
  an email holding one is refused (D-136 amended 2026-12-06; the bots' `appConnected.js`).
- A button's change the person's approval rules ask about is kept for them (`app_connected_confirms`) and the button's
  result gets `{ confirmConnected: { id, question } }`; the app frame asks with the shared confirm dialog, and
  `POST …/apps/:app/connected-confirm/:id` makes it once, as them, within 15 minutes (409 `apps_connected_confirm_gone`
  otherwise). Stale ones go with scripts' old runs. Each change made is an activity row (action `connected`) naming the
  app, the action and the person.
- An account someone else in the home connected is used as freely as the presser's own (D-111; the owner, 21 Dec 2026,
  amending D-311): sending or forwarding from their mailbox, and adding, changing or removing an event in their
  calendar or answering an invitation there, go through the presser's rules alone, exactly as on an account they
  connected themselves. "The person" is who pressed, never the account's adder. Whose a calendar is
  (`connectedAccounts`' `addedByPerson`, counted for a script too, though no mailbox is a script's own for sign-in
  codes) only names it: the rules read "a calendar someone else connected", and a question names who connected it
  ("Shall I move "Dentist" to 2030-03-05 10:00 in the home's Google Calendar Sam connected?"); only the presser can
  confirm it. The same holds for every path through `connected.run`: the mail and calendar interfaces, and an app's
  writing function a bot calls (`app_call`).
- A pressed button is the person asking (D-136, the owner, 21 Dec 2026): `run` gives a pressed change `personAsked: true`
  unless the script or a layer passes `false`, so under Auto-review a pressed send or forward goes without a question,
  and only one of the presser's Always ask rules (or an action that always asks) stops it. A bot's `app_call` keeps what
  its turn says (`asTurnSays`): never the person asking in work another bot asked for or a routine's run.
- An account its connector keeps for themselves (`onlyConnectorWrites`, the owner, 21 Dec 2026) takes a send or change
  only for them. A press of anyone else, a bot's `app_call` for anyone else, a job whose person isn't them and a layer's
  write-through of anyone else's change are refused before anything is sent, changed or asked, as
  `apps_connected_refused` in one sentence: "Sam keeps Gmail sam@example.com for themselves: only they can send or
  change things with it. Reading it is fine." Reads are everyone's. It is decided where the action's account is picked
  (the bots' `connectedApps.js` `connectedAccounts` with `changes`, set by `appFor` from `botActions.js`
  `changesAccount`, every action and the tools that write without one), so a press, a bot and an app share one check.
  An app's job or public form email (D-137) goes from such a mailbox only when the job runs as its connector; a public
  form's visitor is no one, so it's refused (`apps_email_mailbox_kept`, 409, `appMessages.js` `sendEmail`).
- A bot's `app_call` of an action asks as a press does, but in its chat: `runTool` hands the script's connected calls
  the turn's own `attempt` (`asks`, through `scripts.js`' run context and `scriptConnected.js` to `appConnected.js`
  `run`), which takes each change instead of the button's confirm. The person's rules decide, and one they'd ask about
  waits on an approval card for the person the turn works for, nothing made until they say yes (the card makes it).
  Work another bot asked for and a routine's run never count as the person asking, whatever the script passes
  (`asTurnSays`, D-46, D-94), and a routine's Sedna send or assignment asks unless a rule allows it (`asksInRoutines`).
  A made change is in the app's activity as a press's is (`tests/server/appCallAsks.test.js`). A job never changes
  anything.
- `ai.bots()`, `ai.work({ bot, task, items, into })` and `ai.picture({ prompt, into })` for `action` and `job` scripts
  only, when the app allows `"ai"`: they queue app jobs (`ai_batch`, `ai_picture`, with `app_id`) as the run's person for
  the app's bot (D-147, `appBots.js` `appBotOf`: its own, D-144, while it's in the home and not archived, else the
  home's main bot), unless `ai.work` names one (archived refuses), into a text field or a file or picture field. Limits: 1 `ai.work`
  a run, 100 items of 8,000 characters, a task of 2,000, 3 batches of an app waiting or running (counted under
  the app's row lock in the transaction that queues the batch, so runs at once never queue past it), 5 `ai.picture` a run. A preview queues nothing. The Logic tab lists the app's newest 20 jobs with done of
  total and why one failed (`app_jobs.error`).
- The mail interface (D-256), `mail.mailboxes()`, `mail.arrived(mailbox, position)`, `mail.read(mailbox, id)` and
  `mail.draft(mailbox, { to, cc, subject, text })` for `action` and `job` scripts: one shape for Gmail, Outlook, Email
  (any provider over IMAP, D-257) and Sedna (`MAIL_PROVIDERS`; a mailbox naming any other provider is refused as not a
  mailbox `mail.mailboxes()` gave) over `connected.run` (`mail_account.labels` / `sedna_lists.teams`, `mail_account.arrived` / `sedna_messages.since`,
  `read_email` / `sedna_messages.read`, `mail_drafts.create` / `sedna_mail.save_draft`), so the same allowance, person
  and approval rules apply, with 10 connected calls a run of its own; a job's mail calls only read, so its `draft` is
  refused and the run fails (a button's draft goes through the approval rules). A draft's `to` and `cc` are each one
  plain address (no space, control character or header separator), else refused in words before any provider is asked:
  `a draft's to and cc are email addresses, such as kim@example.com: "<it>" isn't one` (D-256 amended). `mailboxes` answers `{ mailboxes: [{ provider,
  account, id, name }], problems }` (a provider not allowed or not connected is a problem, `notAllowed` for the former);
  `arrived` answers `{ messages, position, more, expired? }`, the position the app keeps; nothing of the mail is kept by
  the platform. `docs/providers.md` says what each provider answers.
- Script tests answer `connected` by `"app.action"` (and `"actions"`), `ai` by `"bots" | "work" | "picture"` and `mail`
  by `"mailboxes" | "arrived" | "read" | "draft"`.

## Proved by

- `tests/server/appConnected.test.js` (a press under Auto-review sends without asking; an Always ask rule still stops it)
- `tests/server/onlyConnectorWrites.test.js`
- `tests/server/appsConnected.integration.test.js`
- `tests/server/appsScriptMail.integration.test.js`
- `tests/server/scriptMailRecipients.test.js`
- `tests/server/appMessages.test.js`
- `tests/server/appsAi.integration.test.js`
- `tests/server/appsCanary.integration.test.js`
- `tests/client/apps.vitest.js`
