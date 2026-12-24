# Mercbot as an installed app, and its notifications

Mercbot installs from its own address on phones, tablets and computers, invites people on a phone to install it at the
top of the home page (D-157), works offline enough to say so, takes what other apps share into it, and sends people
notifications on their devices when a bot has news (D-133), through JSKIT's push-core and push-web (D-262).

## Sources

- Main: `packages/account/src/server/pushKeys.js`
- `packages/bots/src/server/pushSweep.js`
- `packages/notices/src/server/wakeLoop.js`
- `packages/account/src/server/keys.js`
- `server.js`
- `config/public.js`
- `packages/bots/src/server/records/pushQueueRepository.js`
- `packages/bots/src/server/records/messageRepository.js`
- `packages/bots/src/server/botLoops.js`
- `migrations/20261129120000_push_notifications.cjs`
- `migrations/20261204120000_push_tables_aside.cjs`
- `migrations/after-push-core/20261204120100_push_core_rows.cjs`
- `package.json`
- `src/public/manifest.webmanifest`
- `src/public/sw.js`
- `server/lib/workerRelease.js`
- `src/public/offline.html`
- `src/public/offline.js`
- `src/public/app-icons/apple-touch-icon.png`
- `src/public/app-icons/badge-96.png`
- `src/public/app-icons/icon-192.png`
- `src/public/app-icons/icon-512.png`
- `src/public/app-icons/maskable-512.png`
- `index.html`
- `src/main.js`
- `src/components/mercbot/appInstall.js`
- `src/components/mercbot/nativeApp.js`
- `src/components/mercbot/notifyNudge.js`
- `src/components/mercbot/MercbotNotifyNudge.vue`
- `src/App.vue`
- `src/components/mercbot/MercbotInstallSection.vue`
- `src/components/mercbot/MercbotInstallGuide.vue`
- `src/components/mercbot/MercbotShell.vue`
- `src/components/mercbot/MercbotAppDevice.vue`
- `src/components/mercbot/MercbotSettingsNotifications.vue`
- `src/components/mercbot/MercbotAccountMenu.vue`
- `src/components/mercbot/accountApi.js`
- `src/styles/mercbot.css`
- `help/install.md`
- `src/components/mercbot/sharedIn.js`

## Public contract

The web app manifest (`/manifest.webmanifest`) installs Mercbot as a standalone app with its icons, light and dark
theme colours, shortcuts (New room `/?go=new-chat`, Recurring tasks `/?settings=recurring-tasks`, and Home files `/?go=files`, which the start page takes on to the last home's Home files page) and a share target
(`POST /share`, multipart: title, text, url, files). With `launch_handler` `focus-existing`, opening the app again while
it's open hands the launch's address to `launchQueue` (`MercbotAppDevice.vue`): New room and a share are done in the
open shell, Recurring tasks becomes Settings' address, the rest goes through the start page; the launch that opened
the page (its navigation's address) isn't done twice. The service worker (`/sw.js`, scope `/`) answers a page that can't
load with `/offline.html`, never for `/api`, `/a`, `/p` or the first path segments a copy built on Mercbot lists as its
own pages outside the app (`src/public/sw-extensions.js` `otherPages`, none in Mercbot's own, D-133's 2026-12-23
amendment), and the offline page's script and icon from
its own copy when the network can't give them. The offline page tries again by itself until the page answers, then
reloads it; its Try again tries at once, saying "Trying…" (and doing nothing more) while a try is out, and after one
that failed its status line says "Mercbot still can't be reached. It keeps trying by itself.". The worker keeps the built files under `/assets/` that the server marks `immutable` (a release's, named by their content; never a development server's bundle, D-160) and nothing else, in a cache
named by its release, which the build writes into the worker (`server/lib/workerRelease.js`, `vite.config.mjs`) so
each release's worker is installed anew and, activating, drops the last release's cache, and turns a share of at most 10 files and 100 MB in all (`SHARE_FILES`, `SHARE_BYTES`; D-133 amended 2026-12-06: any site's page can open the share target) into `/?go=share&key=<key>`; past either cap nothing of it is kept (a body far past it is refused before it's read) and the app opens at `/?go=share&refused=files|size`, the shell's message saying "Mercbot takes up to 10 files in one share. Share fewer from the other app." or "Mercbot takes up to 100 MB in one share. Share less from the other app." (`MercbotAppDevice.vue`; any other reason the existing "couldn't be read" words). Otherwise, at `/?go=share&key=<key>`, the shell asks **Send to a chat** (with no chats it says "No chats yet.", a search that finds none "No chat by
that name."; past its first 50 chats it says "Showing 50 of N chats. Type more of a chat's name to find it."): the share, kept an hour under
its one-time key, is read once a chat is chosen and goes into that chat's message box once it's the chat open, or says
it's gone (`sharedIn.js`).

Notifications are JSKIT's push-core's (D-262), on its own routes, each the signed-in person's own and in no home:
`GET /api/push` answers `{ publicKey, configured: { webpush, apns, fcm }, devices, settings }`, each device
`{ id, kind, label, environment, createdAt, lastSeenAt, tokenHash }` and the settings `{ kindsOff, showText, quietFrom,
quietTo, timeZone }`; `POST /api/push/devices` registers this device (a browser's `{ kind: "webpush", token: <push
address>, p256dh, auth, label }`, a phone's APNs or FCM token), refusing a push address that isn't a known push service's
(400 `push.device.endpointRefused`) and a browser another person registered without its own keys (409
`push.device.taken`); `POST /api/push/devices/forget` `{ kind, token }` forgets this device, as signing out does;
`DELETE /api/push/devices/:id` removes one of the person's devices; `PUT /api/push/settings` saves them whole. The
kinds are `results`, `waiting` and `messages` (`config.push.kinds`, each a switch in Your account → Notifications). The key a
browser subscribes with is made from `MERCBOT_PUSH_SECRET` (`pushKeys.js` `withPushKeys`, push-core's
`PUSH_VAPID_*` where a copy sets none), the same since D-133, so every subscription keeps working; without the secret,
web push is off. Mercbot's screens read it through `accountApi.js`, in the shape they always had (`results`, `waiting`,
`messages` switches), and reach push-web's client through `appInstall.js` (`configurePushClient`, `allowNotifications`,
`stopNotifications`, `thisDeviceIn`).

A notification is `{ kind, title, body, hiddenBody, url, group, channel, badge }`: the chat's or the author's name (a
bot asked by another and not in the chat named with the bot that asked it, "Learner, asked by Mercbot in Plans"), the
message's words (or, for a person who hides text, its kind's own words), the chat's address, `chat-<id>`, the kind's
Android channel, and the person's unread chats in that home for the app's icon, a muted one left out, as the open app
counts them.

## Behavior

On a phone (a touch screen at most 700px wide), the home page opens with the invitation to install: above whatever page
is at `/`, for everyone, and at the top of the home's shell, which takes the height left; over an open chat or page the shell's is one short bar (the small cloud, "Put Mercbot on your phone" and **Install**, `compact`), so the conversation keeps the screen. It shows every visit, with
nothing to put it away, and only while Mercbot doesn't run as the installed app (`display-mode: standalone`,
`navigator.standalone`) and the browser hasn't just said it was installed. Its **Install Mercbot** and the account
menu's **Install app** install the same way (`useAppInstall().install()`): the browser's kept offer shows its own sheet,
once; without one, the guide for the device opens (Share → Add to Home Screen on an iPhone or iPad, else the browser's
own menu from a normal tab, with Install and never Create shortcut, which makes a shortcut the browser opens, its own
logo first: D-287), from the app's one guide.

A message's append queues a notification (`push_queue`, one insert in the append's transaction, nothing read but the
chat's people) for each person it concerns (`pushRecipients`): everyone but its author and those who muted the chat in
a chat of one person or two people's direct chat (the chat's own update in the append says which, in the same
statement), else those a message mentions and the person a bot's work is for. Its kind is `waiting` when a bot's message
asks something of them, `results` for a bot's post in background work (a routine or a watch), else `messages`.

A server's sweep sleeps until the queue's first notification is due, at most a minute (`wakeLoop.js`, D-222), and a
chat's news (the `bots` notices, which reach every server) has it look 15 seconds on, when the notification that
message may have queued falls due. It claims due rows batch after batch until one comes back short (at most 20 batches
a sweep, the rest a second later), each batch up to 100 due rows (SKIP LOCKED, so once across servers), each with its
home, and, with them, those people's own other rows for those chats (exact person and chat pairs, never another
person's or chat's, up to 1,000; any past that wait for the next sweep), due or not, deleting them all in one short
transaction; each person and chat becomes one notification about the newest message, as the most pressing kind. Those
whose chat is now read (not unread, or read past the message) or muted, or whose chat or message is gone, are
dropped: the sweep reads only those people's own places in those chats. The rest go as their person's settings allow
(the kind on, outside quiet hours), named after the chat, the bot of a person's own chat with it, or the other person
of two people's direct chat, and linking to the chat in its home (the batch's homes read at once), handed to push-core in
one call (`sendEach`), which sends to every device of theirs as their settings allow (the kind on, outside quiet hours):
in production through web push, APNs or FCM, elsewhere logged. A batch whose sending fails (push-core's, or a read
for it) is put back as the sweep folded it, due a minute later (`putBack`), and the failed sweep is logged: none is
lost, and each goes once, at a later sweep. A device its service no longer knows, or the fifth
failure in a row, is forgotten; push-core reads the batch's devices and settings in a few statements however many.

On the device JSKIT's worker, which Mercbot's loads first (`importScripts("/jskit-sw.js")`, with Mercbot's icon and badge
in `self.JSKIT_PUSH`), shows it with the chat's group as its tag (a newer one replaces it), sets the icon's count, and
opening it takes a Mercbot window to the chat (push-web routes it), or opens one; an address on another site, or another
scheme, opens Mercbot's start instead. Inside a phone app, push-web registers the phone's own notifications and a tap
opens the chat. A device kept with an address outside the push services is never called and is
forgotten at the next send. A copy built on Mercbot that signs people out has the browser forget its subscription
first (`useAppInstall().stopNotifications()`).

While notifications are off on a device (no device of the person's with this browser's subscription) and the server
sends them, Mercbot says so (`notifyNudge.js` `nudgeFor`, `MercbotNotifyNudge.vue`, mounted by `MercbotAppDevice.vue`;
the owner, 29 Nov: "the most important thing that happens on mercbot"). As it opens, once a visit (sessionStorage), it
asks: "Turn on notifications", **Not now** or **Turn on**, whose click is the browser's permission question. Then a bar
at the top of the shell (first in its column, pushing the frame down) says they're off, with **Turn on**; put away (its
close, or **Not now**), it comes back an hour later (localStorage). On an iPhone or iPad not on the Home Screen both say
to add it there, with **Show me how**; with permission refused, there's no question (the browser won't ask) and the bar
says to allow it in the site settings. The question, and the bar before it, waits while a part of the shell holds the
page with its dialog (`shellChat.js` `held`: a copy's own first windows), and the apps tour waits for the question
(`notifyNudge.asking`), so a first open shows one window at a time. **Do not remind me about notifications being off** (Your account →
Notifications, under this device's switch, per device in localStorage) is the only thing that silences both. Your account → Notifications
saves one change at a time, each save the whole settings as they are then: a change made while one is out goes once it
answers, with every change so far, so two quick changes can't land out of order; a change that fails puts back what
the server last kept and says what went wrong under the card until the next change is made
(`MercbotSettingsNotifications.vue`);
Send a test notification ("Sending…") and a device's Remove ("Removing…") are sent once, pending until the answer. Inside a phone app this device's permission is the phone's own (`useAppInstall().permission()`, push-web's; on the
web the browser's), read as the question, the bar and Your account → Notifications look; it has no Send a test notification row,
which needs the web's service worker; and a phone that was told no reads "Notifications are blocked for Mercbot on
this phone. Only the phone's Settings can allow them again." (the bar adds that the person won't know when someone
messages them), whose **Show me how** gives the phone's steps (Android: Settings → Apps → Mercbot → Notifications;
iPhone: Settings → Notifications → Mercbot). Turning notifications on leaves no wait behind once the device answered.
Browser specs run as a person who chose it (the harness's init script), but those that test it (`optInNotifyNudge`).

## Data

`push_devices` (a person's devices, unique by kind and token hash, at most 20 kept) and `push_settings` (one row per person
who changed theirs), push-core's (D-262), with cascades from `users`; its migrations run after Mercbot's own
(`package.json` `jskit.migrations.afterApp`), between the one that puts Mercbot's tables of those names aside and the one
that carries their rows across (`migrations/after-push-core/`); `push_queue`
(`(workspace_id, id)` key, indexed by `send_after` for the sweep and by person and chat for folding), the bots', with
cascades from homes, people and chats. Queueing is one statement whatever the number of people; the sweep's reads are a
fixed number per batch.

## Verification

`tests/client/installSection.vitest.js` and `tests/e2e/install-section.spec.ts` (the invitation to install and its
button's three ways), `tests/client/installedApp.vitest.js` (turning notifications on and off through push-web, the
device's name, Mercbot's outcomes and words, this device among the listed ones, inside a phone app, this device's
permission and the phone's own steps to allow it), `tests/client/notificationsInPhoneApp.vitest.js` and
`tests/client/notifyNudgeInPhoneApp.vitest.js` (no test notification and the phone's blocked words),
`tests/client/notifyNudgeWaits.vitest.js` (the question waiting for a part of the shell's dialog, and the apps tour
waiting for the question),
`tests/client/notificationSettingsSaves.vitest.js` (one save at a time, and a refusal putting back what was kept),
`tests/server/pushRules.test.js` (the key the same since D-133, push-core's settings made from the secret, who hears of
what, a notification's words), `tests/server/pushRoutes.integration.test.js` (push-core's routes in Mercbot's server: the
key made from the secret, signed out, an address inside the network or not a push service's, another person's device, a
forged request), `tests/server/push.integration.test.js` (the 15-second rule, folding past 1,000 other waiting
notifications, read and muted chats, direct chats named after the other person, what push-core is handed and what it
answers, homes read once and the batch in one call, 250 due in one sweep, a batch whose send fails put back and sent once later, the icon's count per home with muted chats
left out, the queue's constraints, and fixed query counts at 5 and 41 people), `tests/server/pushCoreRows.integration.test.js`
(every device and setting carried into push-core's tables exactly, and the order the migrations left run in on a database
that ran Mercbot's), `tests/server/serviceWorker.test.js` (the worker, with JSKIT's in it; a share of more than 10 files or 100 MB kept
nowhere) and `tests/client/appDeviceShare.vitest.js` (what a refused share says).
