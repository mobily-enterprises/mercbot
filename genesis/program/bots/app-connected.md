# Connected apps and AI work for apps

The bots' side of apps' scripts using connected apps, bots and pictures (D-136): the bots' own connector tools, built
for one person with no chat, and the runner that does the AI work scripts queue.

## Sources

- Main: `packages/bots/src/server/appConnected.js`
- `packages/bots/src/server/appMessages.js`
- `packages/bots/src/server/appAiWork.js`
- `packages/bots/src/server/BotsFeature.js`
- `packages/bots/src/server/botLoops.js`
- `packages/bots/src/server/scriptWriter.js`

## Public contract

- `mercbot.app-connected` (BotsFeature): `usable(id)`, `choices(call)`, `actions(call, allowed)`, `guide(call,
  allowed)` (the Builder's list of each allowed, connected app's actions with their inputs), `run(call, { app, action,
  input, account }, mode, outcome)` and `runConfirmed(call, app, { actionId, args })`. Calls reach only the named app's
  accounts; every rule of the bots' tools holds (whose accounts, Sedna's confirmed person, hidden sign-in codes,
  switched-off actions, pacing, test copies logging changes). Chat-only actions and those that use a bot's files are not
  for apps (`apps_connected_no_action`). In `"button"` mode a change goes through the person's approval rules
  (`approvals.decide`, an AI call recorded for the home and the person who pressed, purpose `button_rules`, D-73):
  made, or kept in `outcome.waiting` with its question; `"read"` refuses any change
  (`apps_connected_write_refused`). A script's input is parsed by the tool's input schema before the tool runs (400-like
  `apps_connected_input_invalid`, "<App>'s <action> doesn't take that input: <field>: <why>.", the app never asked), and
  an MCP app's action gets `use <action>` as its words of what it does. Every call passes `script: true` to the
  connected accounts, so no account is the person's own to a script: sign-in codes and links stay hidden in its mail and
  Sedna reads, the presser's own included, and its forward of an email holding one is refused in a script's own words
  ("…an app's script never forwards one, so it wasn't forwarded."). A script's calendar watch names only this copy's own
  webhooks (`hooksAt`: `APP_PUBLIC_URL`'s origin, else the local server's, under `/api/hooks/`), and a script reads
  calendars and contacts with their outside words as they are, where a bot's are marked (D-136, amended 2026-12-06). Answers are the tools' own data with words from outside (a mail's sender, subject,
  snippet and text) plain, as the app's records keep them; a bot's turn gets the same words marked as information only.
- `runAppAiWork` (the app job runner's `run` for `apps.jobs.isAiWork`): an `ai_batch` is one session in the bot's own
  voice (its name, template and additions), the task once and each item a turn, the last 3 turns kept; item text is
  wrapped as information only; each answer (at most 4,000 characters) goes into its record's field through the gate as
  the job's person as it comes, its steps saved, so a server that takes it over goes on from the first unanswered item;
  the items' texts are dropped once done. An `ai_picture` is checked (prompt, then picture), made with the home's picture
  model and attached to the record's field. Both run inside the meter as the person; what can't go on fails the job with
  why (`apps.jobs.fail`), in words for the person who reads it in the Logic tab: a batch stopped by a refusal (the
  meter's, D-73, or the data gate's) says it in its own words, and one stopped by the AI provider or anything else on
  Mercbot's side says "It stopped at an item: the AI provider couldn't answer just now." or "…something went wrong on
  Mercbot's side." with "Try again in a moment.", its cause logged (`stoppedBy`); a picture's every refusal is "<Bot>
  couldn't make the picture: <why>", the why the checker's own sentence when it gives one (D-90), else Mercbot's ("That
  picture can't be made from this description, so none was made.", "Pictures aren't set up on this copy of Mercbot.",
  and for the picture service's own refusal or failure "The picture service wouldn't draw that description…" or "The
  picture service failed just now, so none was made. Try again in a few minutes."; `pictureMaker.js` `pictureRefused`,
  `PictureError.forPerson`), never the instructions a bot is given nor the service's own code or message.
- The Builder's script guide names the `connected` and `ai` calls, and each prompt says which connected apps the app may
  use (with each action's inputs) and whether it may use bots and pictures.

- What apps send by themselves (D-137, `appMessages.js`): `notifyMembers` posts the home's main bot's message in each
  person's own chat with it, as that person (unread and push like any message); `sendEmail` sends from the chosen
  mailbox through Gmail or Outlook, logged instead outside production (`sendOrSimulate`, D-69), and refuses a mailbox
  no longer connected (`apps_email_mailbox_gone`); `mailboxes`, `members` and `managers` (`chats.managersIn`, the home's
  owners and admins alone in one statement, the same rows at a home of 1,000 members as at one of 4) answer the apps'
  settings and checks.
- An app's mail draft may carry up to 3 of its records' files (`attach`, D-140), read through the data gate as the
  person (`gate.recordFile`, 3 MB each); a bot's tool doesn't offer it (`attachOf`, `apps_connected_attach_invalid`).

## Proved by

- `tests/server/appConnected.test.js`
- `tests/server/appAiWork.test.js`
- `tests/server/appsScriptWriter.integration.test.js`
- `tests/server/appMessages.test.js`
- `tests/server/appMessagesAudience.integration.test.js`
