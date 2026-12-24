# Bot computer

Gives each chat one small desktop with a web browser, run by the chat's leader bot, that the chat's people can watch
and take over (docs/architecture.md §3.5, decisions D-11 to D-14; D-112's D14 and D16; D-197).

## Sources

- `migrations/20261113120000_baseline.cjs`
- `migrations/20261122120000_chats_core.cjs`
- `migrations/20261122130000_computer_control.cjs`
- `migrations/20261215120000_chat_computers.cjs`
- Main: `packages/computer/src/server/ComputerFeature.js`
- `packages/computer/src/server/registerRoutes.js`
- `packages/computer/src/server/shellQuote.js`
- `packages/computer/src/server/types.js`
- `packages/computer/src/server/computerControl.js`
- `packages/computer/src/server/computers.js`
- `packages/computer/src/server/computerRecords.js`
- `src/components/mercbot/MercbotChatComputers.vue`
- `src/components/mercbot/MercbotChatComputer.vue`
- `src/components/mercbot/MercbotLiveView.vue`
- `src/components/mercbot/computerApi.js`
- `src/components/mercbot/chatPlace.js`
- `src/components/mercbot/useLiveView.js`
- `packages/computer/src/server/computerManager.js`
- `packages/computer/src/server/browserTabs.js`
- `packages/computer/src/server/signInChain.js`
- `packages/computer/src/server/webPage.js`
- `packages/computer/src/server/recorder.js`
- `packages/computer/src/server/browserState.js`
- `packages/computer/src/server/desktopSandbox.js`
- `packages/computer/src/server/cdpBridge.js`
- `packages/files/src/server/gateway.js`
- `packages/computer/assets/terminal.svg`
- `scripts/measure-browser-speed.mjs`
- `packages/computer/src/server/stagehandModel.js`
- `packages/computer/src/server/desktop.js`
- `packages/computer/assets/wallpaper.png`
- `packages/computer/assets/browser.svg`
- `packages/computer/src/server/vncBridge.js`
- `src/components/mercbot/MercbotVncScreen.vue`
- `src/components/mercbot/screenTouch.js`
- `src/components/mercbot/useViewerFocus.js`
- `src/browser.js`
- `packages/computer/package.json`
- `src/components/mercbot/MercbotHandoverCard.vue`
- `src/components/mercbot/MercbotLightbox.vue`
- `packages/computer/src/server/codingRuns.js`
- `packages/computer/src/server/codingSandbox.js`
- `packages/computer/src/server/openApps.js`
- `scripts/measure-coding-sandbox.mjs`
- `scripts/coding-tools/package.json`
- `scripts/coding-tools/package-lock.json`
- `packages/computer/src/server/computerFreezing.js`
- `packages/computer/src/server/computerHolds.js`
- `packages/computer/src/server/wakeLimits.js`
- `packages/computer/src/server/computerSnapshots.js`
- `packages/computer/src/server/helperProcess.js`
- `packages/computer/src/server/standInDesktops.js`
- `packages/computer/src/server/tableResources.js`
- `packages/computer/src/server/computerStarts.js`
- `packages/computer/src/server/computerRoom.js`
- `packages/computer/src/server/pagePicture.js`
- `packages/computer/src/server/programEnv.js`
- `migrations/20270121120000_computer_starts.cjs`
- `migrations/20270224141000_chat_computers_turned_off.cjs`
- `src/components/mercbot/sharedScreen.js`
- `src/components/mercbot/computerPaste.js`
- `src/components/mercbot/MercbotPasteButton.vue`

## Public contract

**One computer per chat, run by its leader** (D14, D-112, D-197). A chat's computer belongs to the chat: everyone who
can open the chat can watch it and use what is signed in on it (a Public chat's computer is the whole home's), and
nothing on it reaches another chat. Only the chat's leader bot uses it (bots `records/leader.js`, `bots/bot-tools.md`):
it has the computer's tools, is taught on it, gets a coding run's report and a held computer's warning, and its time
awake is counted for it (`computerPlaces` `botPlaceOf`, `computerTime.js`, D-206). Bots coming and going never put it to sleep; deleting the chat removes
it.

**Keying.** The computer service is keyed by `computerId`, the chat's id. `chat_computers`, `chat_browser_state` and
`chat_computer_tickets` hold `conversation_id`, and go with the chat (ON DELETE CASCADE). `chat_computers.controlled_by`
and `controlled_at` say which person has control now, and `chat_browser_state.sign_ins` lists what it is signed in to
(`[{ label, kind, since }]`, kind `site`, `coding` or `sedna`). `migrations/20261215120000_chat_computers.cjs` made
them and ported the per-bot computers once (each chat took its bots' browser used last), dropping their tables.

**Routes** (`/api/w/:workspaceSlug/chats/:chatId/computer…` and `…/computer/screenshots/:name`): that chat's computer,
for anyone who can open the chat; a chat they can't open is 404 `computer_not_found` ("That computer isn't here.").
`GET …/computer` answers `{ state, url, error, control, signIns, start, off }`; `POST …/wake`, `…/sleep`, `…/ticket`, `…/open`, `…/take-over`,
`…/hand-back`, `…/paste` and `…/reset`, and `GET …/stream`. A computer's files are its chat's and the home's (`/files/chat`,
`/files/shared`, `files.store.placeFor` with no bot), and `POST …/computer/open` opens a file from there. What changes
what is on the computer, `POST …/open`, `…/take-over`, `…/paste` and `…/hand-back`, is for one of the chat's people
alone (`seatedPlaceOf`, `seated`, `chats.isPerson`, D-74 amended 2026-12-23), though whoever has control always hands
it back: someone who reads a public room without joining it is refused 403 `bots_chat_join_first` ("Join this room to
use its computer."), as writing there is; they still watch it, wake it and turn it off. `POST
…/computer/reset` starts the chat's computer afresh, its saved browser and sign-ins gone, by the person who started the
chat or the home's owners and admins. A ticket for a computer that's asleep is 409 `computer_asleep` ("The computer is
asleep. Wake it to see its screen."), a file no app on the computer opens is 415 `computer_open_unsupported`, an open
the computer refuses keeps its own status and code, and a screenshot that's gone is 404 `computer_screenshot_not_found`
("That screenshot isn't there any more."). `POST /api/w/:workspaceSlug/computers/reset` (Settings → Computer → Reset) resets
the computers there are (one that has run or has a saved browser, `computers.existing`) of the chats whose only person
is the caller; a chat with other people keeps its computer, which is theirs too, and an archived chat's is read-only
(D-101). The chats the caller is alone in are one query however many chats they have (`chats.aloneIn`), then one
read of which have a computer; those start fresh three at a time (`RESETS_AT_ONCE`), the next three once those are
done, so a person alone in dozens of chats never starts dozens of computers' work at once. A computer that fails
doesn't stop the rest: the answer is `{ reset }` (how many), or 502 `computer_reset_failed` "<n> of <m> computers couldn't be reset. Try again." A paused home's wake
answers 402.

**Turning it on and off** (D-197: anyone who can open the chat, as anyone can wake it). `POST …/computer/sleep` is a
person's Turn off: refused while someone else has control (409 `computer_driven`, "<Name> is using the computer. Wait
until they hand it back."), it marks the computer turned off by them (`chat_computers.off_by`, `off_at`; `status`'s
`off`, `{ userId, at }` or null, `records.stateOf`, `markOff`) before it goes to sleep, so a screen seeing it go never
wakes it again, and a sleep that fails takes the mark away; one already asleep is only marked. While it's marked
nothing wakes it by itself: `POST …/wake { auto: true }` is a screen's own wake (a view showing it, or one it stopped
under) and answers the status with nothing woken; a wake without it is a person's Turn on, which clears the mark first.
Its next start from asleep, a person's or its bot's own work, clears it too (`recordState`), and their account going
does (`ON DELETE SET NULL`). Each answers the status.

**Taking over and handing back** (D16, `computerControl.js`): one of the chat's people takes its computer over, from
its leader or from another person (403 `bots_chat_join_first` for anyone else, above), and one of them, or whoever
has control, hands it back. Each posts a line in the chat
("<Name> took over the chat's computer.", " from <Other>" when taken from someone; "<Name> handed the chat's computer
back.", its `computer: { chatId, control }`) and answers `{ messages, control }`; the chat's people hear a `messages`
and a `computer` event (`{ chatId, control }`) on bot events, on any server. While a person has control the leader's
computer actions are refused (409 `computer_person_in_control` "<Name> has control of this chat's computer. Wait until
they hand it back."); a computer that goes to sleep is its leader's again. A take-over whose wake fails (its browser
or desktop didn't start) is 409 `computer_not_started` ("This chat's computer couldn't start. Try again in a minute."),
as one that lost its computer meanwhile is; a refusal the wake made itself (every computer busy, a server stopping) keeps
its own words and code. **Paste** (D-282, `computerControl.js` `pasted`, `computerManager.js` `pasteInto`, `computerPaste.js`,
`MercbotPasteButton.vue`): the person in control's paste goes to `POST …/computer/paste { text }`, which puts it into the
page of the computer's browser that has the focus, exactly (`Input.insertText`; `{ inserted: true }`), up to 20,000
characters. With another window in front nothing is put in (`{ inserted: false }`, no line) and the page types it on the
screen, up to 5,000, asking again with `{ text, typed: true }` and only what the keyboard types (printable ASCII, line
ends as Return, tabs as Tab; else 400 `computer_paste_untypable`); anything else is named first ("Some characters
(accented letters, other alphabets, emoji) can only be pasted into the computer's browser: here they'd be left out.") and
left out only on Paste the rest. Each paste posts "<Name> pasted 1,234 characters into the computer." ("1 character"),
never what. It's refused to anyone else (409 `computer_not_in_control` "Only the person in control of the computer can
paste into it. Take over first."), for no text (400 `computer_paste_empty` "There's nothing to paste."), over its cap
(400 `computer_paste_too_long`: "That's 23,481 characters; the most you can paste is 20,000.", typed "That's 6,200
characters; the most you can paste outside the computer's browser is 5,000."), and in an archived chat. Paste reads the
clipboard; where the browser can't or won't, a "Paste into the computer" box opens, which also holds a paste that needs
a word first, with why. Each sign-in the bot makes there (a website's, a coding tool's, Sedna's) is noted in its sign-ins list, and the
chat gets D14's line, naming the site (D-233): "Signed in to GitHub on this chat's computer. Everyone who can open this chat
can use it." (`signInLine`).

**In the chat's details** (`MercbotChatComputers.vue`, `MercbotChatComputer.vue`): its Computer tab has one entry,
"This chat's computer", with "Run by <Leader>" (the chat's leader, `chatView.js` `leaderLine`), "It belongs to this
chat. The chat is public, so everyone in <home> can watch it and use what's signed in on it." (or, Private, "Only the
chat's members can watch it and use what's signed in on it."), its state ("Off", "On", or "Starting…" with its step, "Starting… <phase>, step N of 4", read again as a start ends
or the computer sleeps, from the chat's one state stream, with " · You have control" or " · <Name> has control"),
Turn on while it's off and Turn off otherwise (held while someone else has control; each sent once, the status it
answers shown, a refusal in the server's words), "Signed in on it" (each sign-in, coding ones as "<label> (coding)", or
"Nothing yet."), Watch (on a computer that's off, asked first: "Turn it on to watch?", "This chat's computer is off. It starts when you
turn it on, which can take a minute.", Turn on) and Take over, Hand back while anyone has control, and Reset for whoever may reset it (asking
first, "Reset this chat's computer?"); while someone else has it, "<Name> has control of this chat's computer. You can
still take it over, or hand it back to <Leader>." While its status loads it shows a line in its shape (read as
"Loading…"); not loaded, it says "Its status didn't load." with Try again, told once however often news arrives while it
still fails. Hand back and Reset are each sent once however often they're pressed. Only the newest status read shows, and Reset's
answer wins over a read asked before it.
In an archived chat (read-only, D-101) it says "This chat is archived, so its computer can only be watched." and offers
Watch, and Hand back while someone has it, never Take over or Reset, which the server refuses. A chat with no bots says
"No bots in this chat, so its computer isn't used." A bot's card has no Computer tab (D-323): where the bot leads the
open chat its Details says "Uses this chat's computer" with Open, which opens that computer's live view beside the
chat. The live view (`MercbotLiveView.vue`) is
titled "This chat's computer", with "Run by <Leader> · <who can watch it>" under it (`MercbotShell.vue` `liveWhose`),
and shows "Watching" with Take over ("Watching · this chat is archived", without it, in an archived chat), or "You have control. <Leader> waits until you hand it back." with Paste and Hand back ("I'm
done" when the bot asked the person to do something there); Escape hands back. A take-over or hand-back the server
refuses shows the server's own sentence (`accountApi.js` `saidByServer`), as Reset and Hand back in Chat details do. One computer is open at a time (D-185,
`useLiveView.js`): opening another puts the open one away as closing it does (a person in control hands it back), and
opening the one open brings it back full size. Full size, it has two labelled buttons, Make small and Turn off (Turn
off sends the person's Turn off, then the view goes; refused, it says why and stays), and a computer a person turned
off says "The computer is off" over its screen with Turn on, while one starting shows its steps. Make small shrinks the same view, still connected, to a
card at the chat's top right, below its header and left of the app beside the chats and details (320 × 236, 208 × 166 on a
phone): the screen scaled down, "This chat's computer", "Watching" or "You have control" (with a Paste icon, D-282), Restore and Close. The screen
takes no keys or clicks there (control waits), a click on it restores, and the shell's keys and Escape are the chats'
again. Opened on another chat, the screen starts asleep until that computer's stream says otherwise, never as the last
chat's computer was. A stream the browser gives up on (an answer that isn't a stream, such as a proxy's 502 while a
server starts) is opened again by JSKIT's event stream, a second later and longer each time, while the screen is shown
(`computerApi.js` `useComputerStream`), so it never keeps its last
state for good. A hand-over card's Skip and I'm done are pending ("Skipping…", "Handing back…") until the answer and
ready again if it didn't go through; a card is settled once, in its own chat (another chat's computer left open stays
open), and a demonstration stopped twice is saved once.

On a phone (D-201: a touch screen whose shorter side is under 600 px, `src/browser.js` `isPhone`) the live view fills
the display with no title, Make small and Turn off on a small surface at the top and the control pill at the foot; where
the browser can, it goes full screen and locks the screen sideways (`enterLandscapeFullScreen`), given back on minimise
or close, and held upright a card asks to turn the phone. Fingers (`screenTouch.js`, on `MercbotVncScreen.vue`'s
viewport, never seen by noVNC): with control one finger is the mouse (a tap clicks, a drag drags, a long press
right-clicks); two fingers pinch the view in and out, up to four times, around the point between them, and move it;
watching, one finger moves a zoomed view. Once zoomed, Fit in the control pill brings the whole screen back.

**A chat deleted** (`chatRemoved({ homeId, chatId, chatBotIds })`): its computer goes to sleep wherever it runs (a
notice every server hears; one still starting puts away what its step under way opened once that step ends, and
records no computer time), every server removes its own copy of the computer's browser profile, sign-ins and all, and
its desktop (`.data/computers/chat-<id>`, `desktop-<id>`; the manager's `removed`, 2026-12-11: they used to stay on the
disk of every server that ran it), and its folder, its computer's folder and its bots' command outputs go from where the
home's files are kept; each step's failure is said and the rest go on. Every server sweeps at most hourly for computer
folders whose chat is gone.

Everything a computer runs is in gVisor (D-49), and nothing listens on a TCP port but the server's
own (D-68), which is all a published server may bind. Waking a chat's computer starts, on a free
display number picked at that moment: `Xvfb :N` (1280×800, no TCP, no shared memory), the desktop,
`x11vnc` on that display listening only on a Unix socket of the server's own temporary folder
(`x11vncArgs`: `-unixsock`, `-rfbport 0`, no IPv6, `-noshm`), and the computer's **desktop
sandbox** (`desktopSandbox.js`). That sandbox is one gVisor sandbox (`runsc --rootless
--network=none`, on KVM only with `MERCBOT_GVISOR_PLATFORM=kvm`) holding Chrome and the Craft
apps:
- **What it sees:** the toolbox (Chrome for Testing in `/opt/chrome`), its own display's socket alone
  (`displayMounts`: `/tmp/.X11-unix/X<display>`, read-only, never the folder holding every computer's display, which
  Xvfb asks a program on the same machine for no key to reach),
  the profile at `/profile`, Stagehand's extension, and the chat's folders (`noexec`), from `files.store.sandboxFolders`:
  the Database files read-only at `/files/db`, each table not everyone in the home reads whole (every personal table,
  and each private one) covered by an empty folder, as the computer's place names no reader (`desktopSandbox.js`,
  `@local/files/gvisor` `databaseMounts`, D-130 amended 2026-12-23). On a host whose
  programs come from a read-only Nix store (`MERCBOT_TOOLBOX_STORE`, D-86), the toolbox is links into the store made at
  start (`files/shell.md`), `/opt/chrome/chrome` is the store's Chromium, and the sandbox sees the store read-only at
  its own path; the desktop's own programs (`Xvfb`, `x11vnc`, `openbox`, `tint2`, `hsetroot`, `xterm`) are found on
  `PATH` as anywhere, and the browser's launcher (`chrome.sh` in the server's temporary folder) needs that folder to
  allow programs. The office apps there start through the toolbox's nix-ld (D-89) and draw with the store's Mesa,
  whose manifests are where `VK_ICD_FILENAMES` and `__EGL_VENDOR_LIBRARY_FILENAMES` lead (`DESKTOP_GRAPHICS`, the
  same places as in Mercbot's own toolbox). The display's socket is mounted `noexec` and every folder keeps `nosuid,nodev`, so a host's
  `/tmp` that forbids programs doesn't stop the sandbox.
- **Chrome:** Mercbot starts it itself (headful, `--display=:N`, `--no-sandbox` since gVisor is
  the sandbox, `--proxy-server=http://127.0.0.1:3128`), with remote control on port 9222 inside
  the sandbox, which the forwarder offers as `/io/cdp.sock`, a Unix socket on the server
  (`cdpSocket`). Stagehand (`localBrowser.connect`) and Puppeteer take only a `ws://` address, so
  they connect through the server's own port: `cdpBridge.js` gives each browser a route
  `/api/computer-cdp/<key>/devtools/…`, with a fresh random 256-bit key known only to the server
  process, and passes the WebSocket byte for byte to the Unix socket. It refuses an unknown key,
  any path but `/devtools/…`, a connection from another machine, and any request carrying proxy
  headers (`Forwarded`, `X-Forwarded-*`, `X-Real-IP`, `Via`; `@local/files/own-machine`, which a
  Google Drive mount's key route shares), so nothing that comes through the public proxy reaches a
  browser. On a server listening on a Unix socket (D-268), which has no port to come back in on,
  each browser's address is a name no resolver answers, `ws://<key>.cdp.mercbot.invalid/devtools/…`,
  which this process alone connects to the browser's own socket, nothing listening anywhere:
  Stagehand's WebSocket (Node's own) through a process-wide undici dispatcher set the first time a
  bridge is on a socket (every other request goes where it went before), with the Host Chrome takes,
  an address; Puppeteer's as `ws+unix:<socket>:/devtools/…` (`puppeteerEndpoint`). Such a server
  needs `MERCBOT_SERVER_URL`, where other servers reach it. Stagehand's extension, which dials CDP from inside the sandbox
  where the server's port can't be reached, gets Chrome's own address there (`extensionCdpUrl`). Its command line
  (`chromeArgs`) carries Stagehand's flags, which turn off most of Chrome's calls nobody asked for (background
  networking, component updates, sync, Translate), and Mercbot's own `NetworkTimeServiceQuerying` off, Chrome's clock
  check with Google (2026-12-06). The calls behind what a person sees stay: the New Tab page, Google's sign-in check
  (`ListAccounts`), AI Mode's eligibility, the spelling dictionary and an on-demand component update.
- **An ordinary person's browser (D-310):** it runs in its home's time zone, `TZ` in the sandbox's environment
  (`desktopSandbox.js` `desktopEnv`), read as the computer starts (`computers.js` `homeTimeZone`: the apps' time zone of
  its home, D-140, UTC with none or when the read fails), so a home that changes zone has it on its next start. It asks
  sites for English (`--accept-lang=en-US,en`, a page's `navigator.language`), as Mercbot keeps no language for a home.
  Stagehand's WebMCP features stay off (they put WebMCP's API in every page; nothing of Mercbot's uses it).
  `--test-type` is passed once, by the sandbox's launch line (`CHROME_LAUNCH`), only so no "unsupported command-line
  flag" bar for `--no-sandbox` covers the pages; `--enable-unsafe-extension-debugging` and `--remote-allow-origins=*`
  stay because Stagehand's extension needs them (CDP's `Extensions.getExtensions`, and its WebSocket from a
  `chrome-extension://` origin). No page can read any switch, and nothing about the browser is forged.
  `tests/server/toolbox/desktopFreeze.toolbox.js` starts Chrome with that command line, on a blank page and with no
  proxy, so a test's Chrome has no way out of its sandbox.
- **No shared memory on the display:** shared memory ids belong to an IPC namespace, and the apps
  in gVisor would send ids from gVisor's own that Xvfb looks up in Mercbot's, where the same id can
  name x11vnc's segment; Chrome then drew into memory Xvfb never read and produced no frames
  (found on a real host, 2026-11-10). So Xvfb offers no MIT-SHM and x11vnc doesn't use it.
- **No `-localhost`:** it only limits TCP, which `-rfbport 0` and `-rfbportv6 -1` already turn off. x11vnc (nixpkgs'
  0.9.17, which a store host's machines get (D-86), Ubuntu 26.04's and 24.04's) holds the Unix socket's clients to it too:
  it names each "localhost", which doesn't match the 127.0.0.1 it allows, and drops it right after the version
  exchange, so every live view ended in "Couldn't reach the screen" (found on a real store host, 2026-11-19).
  `tests/e2e/live-screen.spec.ts` wakes a computer with a real Xvfb, x11vnc and Chromium, reads its pixels through
  noVNC and the relay, and checks that x11vnc listens on no TCP port, with `MERCBOT_X11VNC`'s x11vnc or the one on
  `PATH`.
- **Internet:** the only way out is the gateway (`@local/files/gateway`, which bots' commands and coding runs use
  too, D-126), an HTTP proxy on the sandbox's `/io/gateway.sock`, reached through a forwarder inside it. It resolves names itself, and refuses
  loopback, private, link-local (cloud metadata), CGNAT, reserved and multicast addresses, the
  server's own addresses and mail ports. It keeps a short list of where it connected. The browser's gateway has none
  of the commands' limits on amounts and connections (D-127).
- **Without gVisor:** without gVisor or a toolbox with Chrome, computers don't start.
- **Cleanup:** sandboxes of a server that's gone are removed when the next one starts; their
  folders are named after their server's process.

Sleeping, or Mercbot stopping, shuts everything down, apps included; which office apps were open, each with its file,
comes back with the computer (**What a wake brings back**, below). If x11vnc
stops by itself while the computer is awake, why is logged and it starts again on a new socket (open live
views reconnect with a new ticket); only after more than 3 stops in a minute does the computer
sleep with "The screen connection stopped." One stopped by putting the computer away is neither: a computer
stays awake until its put-away has ended (`puttingAway`), and its x11vnc, ended with the display, used to be taken
for a stop, logged ("stopped (code 2): caught signal: 15"), started again on the display already gone ("didn't start
again", x11vnc's can't-open-display text) and the computer put away a second time with that error. A computer is
put away once: an idle timer or anything else asking while it's under way waits for the same put-away.

The desktop (D-23, `desktop.js`) is written fresh into
`<data>/computers/desktop-<bot>` on every wake: openbox with our theme (red,
yellow and green buttons on the left, apps opening maximised), the wallpaper set
by `hsetroot`, and two `tint2` bars, started once `hsetroot` has ended (5 seconds at most), as they copy the wallpaper
to look through it: a translucent top bar ("Mercbot", the open
windows, a clock in the home's time zone, D-310: the bars run outside the sandbox and get its `TZ` themselves, with
`TZDIR`, the server's or else `/usr/share/zoneinfo`, where a store's glibc finds the zones: `programEnv.js`) and a
centred dock with Browser (a new window of the computer's
Chrome) and the office apps, and a Terminal. Right-clicking the desktop shows the same apps. The
office apps run in the desktop sandbox. The Terminal is an xterm attached to the
leader's command-line session in the chat (`files/shell.md`, `botPlaceOf`), attached and ended by the leader's seat
(never by the computer's id, which is the chat's): the leader's commands live above, the person's own shell below; a
chat with no bot to lead it has no Terminal. Without `tint2` or `hsetroot` the desktop has no bars or wallpaper.
Every xterm the server opens there (`xtermCommand`: the Terminal, a coding run's progress, a sign-in) runs, in
Mercbot's own namespace (D-68), in a user namespace of its own as the host's own user (`asHostUser`): as that
namespace's root, xterm gives its program root's groups before starting it, which a user namespace refuses, and the
window closed at once. `tests/server/xtermWindow.test.js` starts one there with a real Xvfb and xterm.
`POST …/computer/open` (`{path}`, a path in the chat's or the home's files; one of the chat's people alone, else 403
`bots_chat_join_first`) wakes the computer where it runs (the `open` operation is forwarded like the others) and opens that
file in its app; the viewer's "Edit on computer" calls it, then opens the live
view in control. The chat's leader opens a file there the same way with its `open_on_screen` tool (`webTools.js`,
`computer.botOpen`: `open`, refused as the leader's other computer actions are while a person has control, D16, where
the person's own Edit on computer goes on; a `/files/bot` path refused, as the chat's computer hasn't it, and a file
no office app opens or that isn't among the turn's files refused in words before the computer is woken for it), then hands
the screen over with
`ask_for_help`: its instructions say `use_app` works without a window and `open_on_screen` puts a file in its app on the
screen (a bot told the apps had no window said it couldn't, 19 Dec). The server running the computer fetches the file first (`desktopApps.command`, `fileOnComputer`):
its folders are its copy of the chat's and the home's files, pulled as the computer woke, so a file a bot made since on
another server is there only once fetched (on 19 Dec, on a copy with several servers, the desktop's check refused such a spreadsheet). The
desktop's check refusing a file is said as it is, 409 `computer_open_refused`. A failure that isn't a refusal says which step failed, with `computer_open_failed`: "The computer
didn't start.", "There's no app for this file on the computer." (the office apps aren't installed on that server) or
"The app didn't start.", the real reason going to the server's log. Archiving or deleting a bot never puts a chat's computer to sleep (D-197: where it led, the next bot
leads); `sleepHome(home)` puts every computer of the home to sleep when a move of its files starts (D-80).

**Coding tools (`codingRuns.js`, `codingSandbox.js`, D-77).** Claude Code and
Codex CLI, pinned in `scripts/coding-tools` (npm lock with integrity) and installed by
`scripts/install-tools.sh` into `.tools/coding`; it says each long step on standard error (waiting for another
install, each download, each install), and a download that doesn't match its pinned SHA-256 sum is deleted, saying to
run it again and that, if it still doesn't match, the address isn't the pinned file. Each is signed in by the person with their own
account, never a shared one (Mercbot resells no credits), through the `code` operation
(`{action: "status"|"signIn"|"start"|"stop"}`, forwarded to the computer's server like the others,
waking it).
- **A sandbox of its own (`startCodingSandbox`).** Every run and every sign-in is a fresh rootless
  gVisor sandbox beside the computer's, never inside it (`runSandboxed`, `@local/files/gvisor`). It
  sees the toolbox read-only, the tools read-only at `/opt/coding`, a private 1 GB `/tmp`, the
  tool's sign-in folder at `/profile/.coding` (its `HOME`) and, for a run, the project's folder at
  its place among the chat's files (such as `/files/chat/website`, or in a Public chat `/files/bot` or
  `/files/shared`); nothing else of the browser profile, the
  computer's `/io` or the bot's folders, and nothing of the server. The computer's own sandbox has
  no `/opt/coding`.
- **Its own gateway:** no network (`--network=none`); a gateway of its own (`sandboxGateway`, as a command's, D-126)
  on a socket in its folder made through the folder's open handle (`--host-uds=open`), behind the same forwarder at
  127.0.0.1:3128, so public
  addresses only: never Chrome's port 9222 (another sandbox's network), the server's loopback,
  private, link-local or own addresses, or mail ports. A coding run's gateway has none of the commands' limits on
  amounts and connections (D-127).
- **Exactly its folders:** both folders are given by their link-free real paths
  (`store.existingFolder`; the sign-in folder must be a real folder of the profile). Since a link
  swapped in as it starts would be mounted instead, the sandbox writes a random mark in each and
  waits for `/gateway/go`: the server opens each path without following links, checks it is still
  that folder, finds the mark through that handle and removes it (`marked`). Otherwise it is killed
  within 20 s ("folders") and the tool never starts.
- **Limits** (`CODING_LIMITS`): 3 GB for the whole sandbox, as gVisor counts it, read from
  outside every second; 512 processes, 4096 open files, 4 GB per file; no per-process memory limit (the tools'
  runtimes reserve far more address space than they use); the run's time, also kept inside by
  `timeout`, so a sandbox whose server is gone still ends. Its folder is named after the server's
  process, so a later server removes what a gone one left. Measured cost: D-77.
- **Sign-in:** an xterm on the screen running the sandbox on its terminal, with no project, for up
  to 30 minutes, one at a time (Codex with a device code), for the person to finish through a
  hand-over. It runs in its own sandbox rather than the computer's because a run can write into
  `.coding` (a tool's settings can name commands to run at its next start). Its `HOME` is
  `/profile/.coding`, inside the browser profile, so the sign-in is sealed and saved with the
  browser's (D-19), removed by Reset, and never in the bot's files or on its command line; a tool
  counts as signed in when its credentials file is there.
- **A run:** `start` runs the tool once per computer, in an existing folder of the bot's files, on
  the bot's brief behind fixed rules (change only this folder; never push, merge, publish, delete or
  sign in; end with a summary), with gVisor as its sandbox (no prompts), for up to two hours. Its
  output goes to the server (the last 20,000 characters) and to a log in the computer's `/io`
  (`coding-N-<random>.log`, at most 4 MB; the server makes it new, so a link the computer's sandbox
  left there is never followed) that an xterm on the screen follows (`FOLLOW_LOG`, reading it again every
  half second: gVisor tells a program inside of no change made outside), so the person can watch; the
  windows the server opens name the computer's display. A computer with a run going is busy and
  doesn't sleep. Putting one to sleep, or a server draining, first stops its run and sign-in and
  waits until the run's ending has been passed on (`stop(computer, "asleep")`); every ending
  (finished, failed, stopped, time, memory, sleep, a start that failed) removes the sandbox and its
  folder. When a run ends, `onCodingEnd` listeners hear it with the computer's chat and its leader (`{ computerId,
  place, run }`, `botPlaceOf`; the bots queue the report in that chat, `genesis/program/bots/bot-tools.md`).

Downloads land in the chat's files (`HOME` is `/files/chat`, the office apps' own settings and recovery copies in
`/files/chat/.apps`); Mercbot's folders are not visible. The desktop's programs keep their own state in the sandbox's
`/tmp`, never in the chat's files, which are the home's and are kept wherever it keeps them (D-25, amended
2026-12-21): every XDG folder (`XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME`) is under `/tmp`
(`desktopSandbox.js` `desktopEnv`), so Chrome's certificate store (`pki/nssdb`), its crash reporter's
`Crash Reports/settings.dat` and sound settings go with the sandbox; only the office apps are started with theirs in
`/files/chat/.apps` (`openApps.js` `OPEN_CHECKED`). Proof: `tests/server/desktopStateFolders.test.js`.
`scripts/measure-browser-speed.mjs` times the gVisor browser on a development machine, on a display
started with the computers' own Xvfb arguments (`xvfbArgs`); if Chrome doesn't connect within 60 s it says so and
what to check, and exits 1. Up to `MERCBOT_MAX_COMPUTERS` (default 3) are awake at once;
idle ones sleep after 5 minutes unless someone is watching or a hand-over is
pending.

**An awake computer nobody uses is frozen** (D-199; `computerFreezing.js`, used by `computerManager.js`;
`desktopSandbox.js` `freeze()`, `thaw()`): at the idle timer's round, once it isn't busy (nobody watching, no hold,
recording, coding run, or step of a bot on it in the last minute) and no sign-in the person asked for is open on it, its
browser is snapshotted as every 30 seconds, and then its desktop sandbox is paused (`runsc pause`, gVisor's own, which
needs no cgroup): Chrome, the apps and everything else in it stop where they are, holding their memory, and use no CPU.
Whatever uses it thaws it first (`runsc resume`), and everything in it carries on where it stopped: every call that goes
through `wake` (each step a bot takes on it, a screenshot, a recording, a file opened on it, a coding run), opening its live
screen (`screen`, now async), and a hold. The 30-second snapshot passes a frozen computer over, as nothing in it can
change. It still sleeps after 5 idle minutes, thawed first so its browser closes and is saved as before. A call that
comes while it's being frozen keeps it from being frozen. A sandbox that can't be frozen stays awake as it was, and
isn't tried again until its next wake; one that can't be thawed is put to sleep, and the call that wanted it wakes it
afresh, its browser as saved just before it froze. `scripts/measure-idle-computer.mjs` measures where an awake
computer's CPU goes, idle, in use and frozen, and how many awake computers a machine holds.
A chat's computer (D-197) is frozen and thawed like any other, by its chat's id: its live view (`screen`), a take-over
(a wake) and Settings → Reset (put away, thawed first) each thaw it before they act.

**A hand-over holds its computer for an hour at most** (D-153, `computerHolds.js` `HOLD_MS`; `computerManager.js` `IDLE_MS`): from
`hold(computerId, true)`, as the bot's hand-over card is posted, the computer is busy, so neither idleness nor another
bot's wake puts it to sleep; `hold(computerId, false)` (the person answered the card) or the hour ending lets it sleep
when idle again, 5 idle minutes as any other. Viewers keep it awake as before, held or not. 5 minutes before the hour
ends (`WARNING_MS`), once per hold and only while it is awake, the computers' `onHoldEnding` listeners hear it with
the computer's chat and its leader (`{ computerId, place }`, `botPlaceOf`; the bots give the leader a turn of its own,
`genesis/program/bots/turns.md`), and the computer stays busy until every listener has answered, the turn's end; one
answering false (its bot was still replying in that chat) is asked again at the idle timer's next round, 30 seconds
later, while the hold lasts. The hold lives in memory on the server running the computer, as the computer does: a
server that stops puts its computers away, held or not.

While awake, a browser profile lives under `MERCBOT_DATA_DIR` (default
`.data`) on the server running the computer.

**A wake ends inside the asking server's wait** (`wakeLimits.js`; the person, 28 Nov, after a wake that never answered):
the whole wake has 150 seconds, under the 180 another server waits for it (`computers.js` `FORWARD_MS`), the wait for a
free place included. Chrome has 60 seconds to answer; then Stagehand's control extension 40 (its connect tried again
inside that, each try cut short rather than waiting Stagehand's own minute), Stagehand 30, Puppeteer 20 and its tabs
20, each within what's left. A first try that fails in a way a second may not (Chrome stopping at once, no answer from the
extension or a step) is tried once more on a fresh desktop while 60 seconds are left; after an extension that never
answered, Chrome's service-worker registrations (`Default/Service Worker` in the profile) are cleared first, and Chrome
registers the extension's worker again as it starts. A wake that still fails ends asleep with its reason, in words for its people (`computerStarts.js` `startWords`: a
refusal's or an error marked `toldPeople`, else "The computer couldn't start.", the step's own error, which may name a
server folder, only in the server's log); a bot's tools that woke it are told the same (`computerFailures.js`
`computerFailure`, in `webTools.js`, `codingTools.js`, `signInCodes.js`), never the start's own error. Chrome writes
its log to the sandbox's `/io/chrome.log`, readable from the server; each failed try logs its end, with the log's last
2,000 bytes read through a handle opened without following a link or waiting on a pipe and checked to be a file, and
what the sandbox said starting Chrome, before the sandbox goes. The retry's clearing of `Default/Service Worker` goes
through `Default` opened without following a link. Putting a computer away closes Chrome through Puppeteer, or through
Stagehand's connection when a wake stopped before Puppeteer connected, and saves its profile only once Chrome has
closed: one that hasn't keeps the last saved profile rather than a half-written one.

**The computer's files (D-50)** are kept with the bots' files, in
`<files>/rooms/<chat id>/` (`store.computerFolder`), outside every chat's and bot's folders, and
never in the database or only on a server's own disk: with the files bucket (D-91) the folder here is
a working copy, its own files pulled before they're read, a screenshot fetched alone
(`store.computerFile`), and what's written sent to the bucket at once (`store.settleComputer`).
While the files aren't available there are no screenshots and nothing is saved.
- **Screenshots:** `screenshots/<chat id>-<16 hex>.jpg` (ported ones keep their bot's number), served only from that
  computer's folder, to whoever can open its
  chat. With a copy
  built on Mercbot that checks pictures (D-90), only the ones a reply shows people are queued in `media_checks`, by
  that reply once its turn is over (bots' `botTools.js`), and checked within minutes; a blocked one is removed and
  then answers as missing. `storeScreenshot` queues none, so every other screenshot is kept unchecked. A screenshot
  opens large in a lightbox (`MercbotLightbox.vue`) that takes the keyboard's focus, keeps Tab inside it and gives
  focus back as it closes (`useViewerFocus.js`).
- **Lifetime:** a computer's folder goes with its chat. Each server looks, at most hourly
  (`sweepFiles`), for folders whose chat is gone, whatever way it went.

Disposable machines (D-19): each chat's browser is kept off the machine, as sealed files in that
folder. `chat_browser_state` holds only which profile file is current, its sha256 and size, the
snapshot's sha256 (`cookiesSha256`), when each was saved, and the address.
- **Saving:** when a computer sleeps or its server shuts down, which office apps its desktop has open is read first
  (D-181, below), then Chrome is closed and
  the profile is archived (tar, compressed with zstd by Node itself, the format `tar --zstd` wrote, so no zstd program is needed; caches and lock files left out, and Chrome's service workers whole,
  `Default/Service Worker`: their registrations kept without their scripts left Stagehand's extension worker registered
  with no script on 28 Nov, which Chrome never started again; with neither kept, it registers the worker again as it starts), sealed
  for its computer by the account's sealed values ("chat_browser_state:profile", and the snapshot
  "chat_browser_state:cookies", each sealed anew when saved, so it moves to the keeper in use as it's next saved) and
  written under a new name (`profile-<time>-<random>.sealed`); the row is
  updated, and only then is the previous file removed. The profile holds the windows and tabs open
  (`Default/Sessions`, a few KB), and the office apps open and which tab is the bot's (`.mercbot-kept.json`, written
  into it just before it's archived). While it's awake, every 30 seconds its cookies (read from Chrome), its open tabs
  (that folder, read from the profile Chrome is using), its open office apps (read from its desktop) and the bot's tab
  are snapshotted, sealed, to `cookies.sealed` (written whole, then renamed into place) when they've changed, with the
  current address; once more just before it's frozen, and not while it's frozen (D-199).
- **Shutting down:** a server that's closing puts every computer away (`serveComputers`, in Fastify's
  `preClose`) before Fastify waits for its connections to end, because Puppeteer and Stagehand reach
  each browser through the server's own port (D-68): left until those had ended, it never came. A
  stopping server then starts no computer again (`computer_server_stopping`), and a screen server
  stopped by the put-away isn't restarted. A computer still starting has its start stopped (ended `abandoned`, asleep
  with no error, so it starts on the next server) and is put away once its step under way has ended, as a Retry's
  stopped start is (2026-12-11: the shutdown used to put it away beside its start, which went on opening its desktop).
- **Waking:** on any server, waking unpacks the newest saved profile (a marker file
  says which one is already there) without what saving leaves out, so one saved before 28 Nov comes back without its
  service-worker registrations too. A snapshot newer than it (its server stopped without putting the computer away)
  puts its open tabs in place of the profile's before Chrome starts, its cookies are set once Chrome runs, and its
  office apps and bot's tab are used in place of the profile's. The saved browser is put in place before the desktop sandbox starts: the
  sandbox shows Chrome the profile folder as it was when it started, so one unpacked in its place after that (as wakes
  did until 30 Nov) was a deleted folder to Chrome, which stopped at once ("Failed to create /profile/SingletonLock: No
  such file or directory", found with real gVisor), and only the wake's second try started it: every first wake on a
  server without the newest profile, such as a new computers machine after a Deploy.
- **The bot's tabs (D-186, `browserTabs.js` `openInNewTab`, `actOnTabs`, `listTabs`):** `browse(computerId, url, { newTab })`
  opens the address in a new tab, which becomes the bot's tab (`watchBotTab`: the computer's address follows it), every
  other tab left as it is; a tab already on that address is switched to instead (`alreadyOpen`). `tabs(computerId,
  { action, tab })` lists the tabs (numbered from 1 in Chrome's order, with title, address and `current` for the
  bot's), switches the bot to one and reads it, or closes one (never the last; the bot moves to the first left when its
  own closes). Every read answers the tabs open afterwards, which the bot's tools pass on (`open_web_page` with
  `newTab`, `browser_tabs`). Tabs the bot opens are Chrome's own, so they're in the profile's session like any other
  and come back on wake with the bot on the tab it was on (proved with a real Chromium in
  `tests/server/browserTabsChrome.test.js`).
- **Exact text (D-187, `webPage.js` `typeInto`):** `act(computerId, field, { text, replace })` types `text` into the
  field Stagehand finds for `field`, never through Stagehand's AI: a person's mouse click on it (`clickAt`, D-310: the
  pointer moved there in 8 steps, pressed for 60 ms), then each line typed a key at a time with a pause of 40 to 120 ms
  after each key (`typeKeys`), or, for a text longer than 300 characters (`KEYED_MAX`), inserted as typed text
  (`keyboard.sendCharacter`), the lines joined by Shift+Enter, after Ctrl+A and Backspace with `replace`, else at the end
  (Ctrl+End). A character no key makes is sent as typed text by Puppeteer's keyboard. A login's values (`typeValues`)
  are typed at the same pace. It answers whether the box holds the text and the end of what it holds (`field`); a box in a frame of
  another site can't be read back and says so. Proved with a real Chromium in `tests/server/typedTextChrome.test.js`.
- **Uploads and long pages (D-188, `webPage.js` `attachFile`, `readPage`):** `act(computerId, field, { file })` gives
  the page one of the computer's files, only a /files path (`uploadable`), as a copy in the computer's shared folder
  (`fileForBrowser`, `computers.js` `browserFile`: read from the chat's folders by its link-free path, written into a
  folder of its own this server makes there under a new name, through that folder's open handle, never through a link
  the sandbox left there): set on a file field directly, or answering the picker a click on the field opens. A read answers
  8,000 characters of the page's text from `from` with the whole text's `length`; `tabs({ action: "switch", tab, from })`
  reads on. Whether a click changed the page is a hash of all its HTML (`fingerprint`); a click that changed nothing is
  tried once more as a person's mouse click at the centre of the element Stagehand picks (`clickDirectly`, D-310),
  never a script's `element.click()`.
- **What a wake brings back (28 Nov):** Chrome starts with `--restore-last-session`, so it reopens every window and tab
  the bot left open, each with its history, scroll position, site storage and form fields (not what a rich editor
  held). The wake keeps them all and opens nothing (`browserTabs.js`), and every tab is followed by the recorder and the
  sign-in chain. The bot's tab is brought to the front, where Stagehand's next step is too. After a snapshot's newer cookies are set, the reopened web pages load once more with them.
  With no tab to reopen (a first wake, or a profile saved before then) it opens the last page, in one new tab, and
  closes the empty ones Chrome opened: never in Chrome's New Tab page, whose own requests, cut off as it's left, Puppeteer
  would count in flight for as long as the tab lived, so each step's wait for a quiet network ran to its 5 seconds. The dock's
  Browser opens a new window of the Chrome already running, and reopens nothing again.
- **The bot's tab (D-182, 30 Nov):** the bot carries on in the tab it was on, though the person left another tab or
  window in front. Chrome gives a tab it reopens no lasting name, so the bot's tab is known by its last pages: as the
  computer is put away (while Chrome runs) and in each 30-second snapshot, the bot's tab's history is read from Chrome
  (`Page.getNavigationHistory`, at most 5 seconds) and its last six pages, ending with the one it's on, are kept
  (`readBotTab`); Chrome keeps six before a tab's page as it reopens it. A wake takes the reopened tab whose last pages
  match the record most, counted back from the page it's on, which must match (`recordedTab`); two tabs whose last pages
  are all the same are the same to the bot, and the first is taken. With no record (a profile saved before then) or no
  reopened tab on the bot's page, it's the one in front in the window last in focus, Chrome's active tab, as each tab
  says within 2 seconds. That had been the rule for every wake, and on a busy server the tab in front sometimes didn't
  answer in time, or no window had focus yet, and another window's tab became the bot's.
- **Apps (D-181, 30 Nov):** the office apps the desktop had open come back too, each on the file it had open
  (`openApps.js`). Each app's window is a program of its own in the desktop sandbox, `/opt/apps/<bin>/bin/<bin>` with
  the file it opened, one of the chat's (`/files/...`), or none when opened from the dock; putting the computer away
  reads the sandbox's command lines (`/proc` there, by one `python3` the server runs in it, at most 10 seconds) and keeps
  each app and file once, oldest first. A wake opens each again once its tabs are back (`openAgain`, only an office app
  on one of the chat's files or none), oldest first, though the sandbox may start them in another order. A wake that
  fails before then is put away with the list it was given, not with what its desktop held; a list that can't be read
  keeps the last one known. "Edit on computer" on a computer that wasn't awake opens no second window of a file its
  wake opened again; asked once it's awake, it opens one, as before. What an app held unsaved isn't kept (the apps keep
  recovery copies in the chat's `.apps` folder), nor which file an app moved to after it opened, nor the Terminal, an
  xterm outside the sandbox. Without the vault key the list stays only in the profile on its server, as the tabs do.
- **Checked:** a file whose sha256 isn't the recorded one, or that's missing, isn't restored.
- **Reset:** clears the saved state too (the row and its files; screenshots stay with the chat). A machine that ran
  the computer before keeps its copy of a profile it saved or brought back (its marker file) only until its next wake
  there: with no saved profile left, the copy goes before Chrome starts (`restore`), so a Reset's sign-ins never come
  back on another server (2026-12-11).
- **No key:** without a key keeper (no `MERCBOT_VAULT_KEY`, nor OpenBao's settings), nothing is saved and a warning is
  logged.

Several servers (D-15): each computer runs on one server, its owner, recorded in
`chat_computers` with its state, address and last error. Servers record
themselves in `mercbot_servers` when they start listening (`MERCBOT_SERVER_ID`,
default host name and port; `MERCBOT_SERVER_URL`, the address other servers
reach it on, default the machine's private IPv4 address when listening on every
interface, otherwise the bound address) and refresh it every 15 seconds; one
silent for 45 seconds counts as gone. A server shut down while it records itself
(closed soon after it listened) starts nothing afterwards and leaves no row: its shutdown waits for the writes under
way, so none of them outlives the server. Any server answers the computer routes: it
reads state from the database, and passes wake, browse, act, fill, screenshot, hold,
sleep and a sign-in's start, page check and end (`startSignIn`, `signInPage`,
`endSignIn`; the last two run only where the computer is awake already, and never
wake or claim one) to the owner through `POST /api/internal/computer`, signed with a secret
kept in `mercbot_settings`; a refusal made there comes back with its status, code and params, so the server that asked
refuses the same way. Each carries whom its work is for (the meter's person, bot, home, recurring task and kind of
work, and its chat, the chat's kind, app and the person's message whose turn it is, D-73), and runs there for all of
them, so a browser step's calls there are recorded in that turn; one asked outside anyone's work runs outside tracked work there too, never
tracked for no one (D-269). When Xvfb or x11vnc fails before it is ready, what it said is logged,
and the computer's screen says only "The computer's desktop didn't start." A computer wakes again on its last server while that
server is alive; otherwise the server that needs it claims it in one statement
and restores its saved browser. Tickets live in
`chat_computer_tickets`; a server given another server's ticket relays the WebSocket
to that server, which uses the ticket up. State changes reach every server's
open streams as PostgreSQL notices (`@local/notices`). A server that can't be
reached at all counts as gone at once: its row is removed and the computer moves
to the server that needs it; a live server re-registers on its next heartbeat,
and only the server holding a computer may record its state, one write at a time per
computer in the order its states change (the manager doesn't wait for a write, and a
first write that loses the race to create the row would otherwise land last). Rows silent for a
day are removed when a server starts. An open live view wakes the computer again
if it goes to sleep (a screen's own wake, so never one a person turned off), but not after its own wake failed (waking, then asleep with a reason): the screen then says "The
computer didn't start." with the reason and Try again, which wakes it once more (`afterStateChange` in
`computerApi.js`).

Where computers run (D-85): a computer no live server holds goes where the
placement says: `PLACE_HERE`, the server that needs it, unless a feature
provides `mercbot.computer-placement` (`ComputerPlacement`, `types.js`). Its
`choose(computerId, servers)` names the server; `servers.here` is the server
asking, and `servers.live()` answers the live servers (`liveServers`: each seen
in the last 45 seconds, with how many computers it holds that aren't asleep).
The computer is taken for that server in the same one statement and its work is
passed there. Null means none can take it: "No computer can start right now.
Try again in a minute." (503 `computer_none_free`). A server that doesn't answer
counts as gone and the computer is placed again, once. The placement's `secret`
signs the servers' calls to each other; `PLACE_HERE`'s is null, for the one in
`mercbot_settings`. A relayed screen carries the same header.

When computers run out of room (D-88): a wake that finds every place on its
server taken puts the least recently used computer that isn't busy to sleep (one still starting is busy: putting it
away wouldn't stop its start, 2026-12-11)
(`made_room`), or after 90 seconds of every one staying busy is refused
(503 `computer_all_busy`, "All N computers are in use right now. Try again in a moment."); a computer no server can take is refused with
`computer_none_free`. Each goes to `mercbot.computer-events` (`ComputerEvents`,
`types.js`) when a feature provides it, with the server it happened on, and
otherwise to the server log (`LOG_COMPUTER_EVENTS`); nothing waits for it.
`servers()` answers every server seen in the last day with its address, when it
was last seen, whether it is alive and how many computers it holds awake.

Teaching: `startRecording` and `stopRecording` run on the owner. While
recording, every tab gets a page script that reports clicks, typed values (never
password or card fields) and Enter presses, Chrome reports page changes, and the
computer stays awake. The script runs in an isolated world of its own
(`mercbot-recorder`, `Page.addScriptToEvaluateOnNewDocument` with its `worldName`, run at once on the page already
open), and only that world has the binding it reports through (`Runtime.addBinding` with its `executionContextName`):
a page's own script can't call it or see it, and events a page fakes (`el.click()`, `dispatchEvent`) aren't trusted
and aren't reported. What the binding receives is still read as untrusted: a click, typed value or Enter keeps only
its tag (20 characters), role (40), label (80), link (300) and, but for a click, value (200); any other field, kind or
non-JSON is dropped, and the page's address is the server's own; recordings stop counting after 10 minutes, and keep the computer
awake no longer, and hold at most 400 events. The live view's teach banner offers Start recording; while
recording it shows a counting timer chip that stops it, a red outline, and an ×
that throws the recording away and removes the banner; a live view closed while recording starts throws it away too,
leaving nothing running. While the computer starts (D-280) the screen shows the start's real phase as its server
reports it (`computerStarts.js`, rows of `computer_starts`: waking, sandbox, desktop, tools, each marked by
`computerManager.js` as its step begins and told as a notice), "Step N of 4", the time since the start began from the
server's `startedAt` and `now`, and, for a cold start (its server's first since it started, before the toolbox
loaded), "Starting this chat's computer from cold — this usually takes about N minutes." from the median of the last 20
cold starts that started (rounded up to the minute; under 5 measured, no number). Past that time (warm: the measured
warm time, or 1 minute; cold without a number: 2), "This is taking longer than usual." with Retry (`POST
…/computer/retry`, taken once on the start's row; the owner stops the start under way and starts again) and Report a
problem (`extensions.reportProblem`, else the help). A failed start shows its error with Retry. Its one moving part is
an indeterminate linear bar moved by transform, paused while the tab is hidden, still with reduced motion. A start is
claimed by its row: one under way per computer across servers (409 `computer_starting` for another). The view takes
its wake's answer as the state until its stream speaks; a stream that hasn't answered is opened again at once with a
fresh ticket up to 6 times ("Couldn't connect to this chat's computer — trying again (attempt N of 6)"), then says it
couldn't connect, with Retry. The page gives a ticket request 8 seconds
and a VNC handshake 15; after three failed tries it shows "Couldn't reach the
screen" with Try again. It counts as connected only once a first non-blank frame
is drawn, which is when Start recording becomes available; Escape closes the live
view while the screen isn't showing.

**One live picture a chat** (`sharedScreen.js`): every view of a chat's computer (the small screen in a room or beside
a bot, the big view, Classic's live view, the working screen and the Your turn card) shows the same connection: one
state stream and one noVNC screen per computer, drawn in an element moved into the frame of the view that holds it (a
full view before one in a chat's line before a small one, the latest of each first), its quality following that view's
size (`livePeek.js` `screenQuality`; with only a small view and the tab hidden, no picture at all), and closed a second
after the last view goes (`LINGER_MS`), so a view drawn in its place keeps it and growing or shrinking never reconnects
or goes black. Taking over is the one deliberate reconnect: a view that drives a screen whose ticket only watches opens
it again with a driver's ticket, and a driver's screen the server ended as control passed opens again at once.

The person sees the whole desktop through noVNC. `POST
…/computer/ticket` (anyone who can open the chat, computer awake) returns a
one-time ticket for that chat's computer, valid for 30 seconds, which drives it only for the person in control in a chat
that isn't archived (`control-<person>-…`, checked again when it's used) and only watches for anyone else
(`view-…`); the page opens `/api/computer-vnc?ticket=…` as a WebSocket, which the server relays to that
computer's x11vnc socket (`vncBridge.js`): a watcher's bytes pass only while they are messages that show the screen,
and anything else (a key, the pointer, the clipboard) ends its screen; a driver's screen ends once control passes or the
computer sleeps. A page that gives up while its ticket is checked, or once it was refused, ends its own socket only, never the server, and leaves no socket to another server open behind it. Watching is view-only; Take over sends mouse and keys through
the same connection. `GET …/computer/stream` sends state and address as server-sent events, ending with its page. One person keeps at
most 8 open in a home on each server (`STREAMS_MOST`, counted by `@local/account/stream-places` `streamPlaces`, as
bot-events and apps-events are, each server its own, D-15): one more is 429 `computer_streams_too_many` ("You have 8
computers' screens open in this home: close one, then reload this page.") until one of theirs closes. The bot's own browsing uses Stagehand
(the premium kind of AI, D-72, through our client-model adapter) and the page; a screenshot-and-click
mode can be added beside it later. Stagehand's extension asks its model over the browser's connection, opened as the
computer woke, so each of those calls runs in the computer's step under way (each queued operation is one, `asStep`,
`inStep`): held and charged for the home, person, bot and recurring task of the step, whoever woke the computer, and,
with no step under way, refused before it goes out (D-269).

**The page in front and sign-in chains (D-77, `signInChain.js`).** A popup a page opens ("Sign in
with Google") comes to the front until it closes, as it does for Stagehand's act: the bot's next
step, `fill`, what it reads and its screenshots use it; opening an address goes back to the bot's
own tab. `startSignIn` opens the first page of a sign-in the person asked for in the bot's tab and
starts its chain there, ending any other. Every tab is followed from when it opens on its own CDP
session, through Chrome's `Page.frameRequestedNavigation` (the page asked for this navigation: a
link, a form, its script), `Page.frameStartedNavigating` (its kind) and `Page.frameNavigated`: a tab
stays in the chain while it moves on by itself or stays on the same page (an anchor, a reload, a
frame inside it), and leaves it when an address is typed into it or it moves in its history. A
popup a tab of the open chain opens is in it, its opening navigation included. That costs three
commands once per tab and none per navigation. The chain ends with `endSignIn`, 10 minutes after it
started, or when the bot opens an address itself (`browse`, `fill` reopening its page); it lives in
the owner's memory with the browser, so a computer that sleeps or moves starts without one. The
page work itself (waiting for a page to settle, what covers it, a direct click, a login's fields and
typing into them) is in `webPage.js`. `browse` answers once the page is usable, never waiting for a load event a heavy
site may never fire (D-154, `webPage.js` `openOn`, `OPEN_LIMITS`): the site has 20 seconds to start sending it; it's
open at its DOMContentLoaded, or before that once a new document's text has stayed the same for a second (scripts
holding up the rest); then it has up to 8 seconds to finish loading or to stop changing. Reading it has 15 seconds and
its screenshot 10 (one that doesn't come in time is left out), so a page comes back well inside the bot's two minutes
for a step, and the computer's one-at-a-time queue never waits behind one that hangs; a site that refuses or sends
nothing, or a page that stops answering, is an error that says so. A page counts as open before a site that draws itself
with its scripts has drawn anything (X's sign-in, empty text that stays the same), so every picture of a page
(`pagePicture.js`, D-154's 2026-12-07 amendment) waits up to `PAINT_MS`, 5 seconds, for its first contentful paint
(`performance.getEntriesByType("paint")`), and a page read waits for it too, so its text and picture are of the page
drawn. A capture is checked as a PNG first (`isUniformPng`: every pixel one colour is a page not drawn yet); a blank one is
taken again once after `RETAKE_MS`, a second, and if still blank nothing is kept: the step answers `screenshot: null`
with `stillLoading`, and the bot is told "The page is still loading, so no picture of it is shown under your reply:
don't say you've shown it." (`pictureTold.js`, on `open_web_page`, `browser_tabs` switch, `use_web_page`,
`sign_in_with_saved_login` and a sign-in's first page). A hand-over's or an approval's picture of a page still blank is
left out the same way. What `browse` reads of a page includes the HTTP status its
document answered with, from Navigation Timing (`responseStatus`) after any redirects: a missing
page's 404, a redirected address's page's own 200, the same when the open page is read again
without reloading, and null when the browser doesn't say. The stand-in computers' pages answer 200.
`signInPage` says whether the page in front is in the open chain and where it started. `fill` (`fillOnPage`) types a
login or code only while the page in front is on its site (`isOnSite`): the same host, the same host and port for a
site named with its port (a router's "192.168.1.1:8080", as the vault keeps it), or a host registered as the
same domain by the Public Suffix List through `tldts` with private suffixes, never a page under a bare suffix, another
owner's private suffix or with no host (about:blank); otherwise it is refused, typing nothing, with 409
`computer_page_off_site` ("The page open on the computer isn't on <site>."). A login goes only into a public
site's https page: on a plain http page of a registered public domain it is refused, typing nothing, with 409
`computer_page_not_secure` ("The page open on the computer is plain http, so nothing was typed: a login for a public
site goes only into its https page.", `securedFor`, `webPage.js` `isPlainHttpOfPublicSite`); an IP address, a single name
or a name under no public suffix (a router, a NAS) still takes http, and a sign-in code alone goes as D-77 says (D-263,
amended 2026-12-06). `fill` with
`inChain` types a code only while that holds, checked just before typing (otherwise
`{outsideChain: true}` and nothing typed), and with `onlyAt` only while the page in front is still
at that address (otherwise 409 `computer_page_moved_on`, "The page has moved on since, so nothing was typed."). The manager's `startBrowser`, `libraries` and `clock` let
`tests/e2e/sign-in-chain.spec.ts` and `tests/server/pageStatusChrome.test.js` run it on a plain Chromium with a stand-in
for Stagehand's AI.

## Proved by

- `tests/server/browserStepsMeteredChrome.test.js`, `tests/server/chatComputers.integration.test.js` (D-269: a browser
  step's model call is the step's, and a forwarded operation carries whom its work is for, its chat and turn too)
- `tests/server/cdpBridge.test.js`, `tests/server/cdpSocketChrome.test.js` (D-268: a browser on a socket-listening server)
- `tests/server/signInChain.test.js`
- `tests/server/onSite.test.js`
- `tests/server/computerQueryCounts.integration.test.js`
- `tests/e2e/sign-in-chain.spec.ts`
- `tests/server/pageStatusChrome.test.js`
- `tests/server/computers.integration.test.js`
- `tests/server/cdpBridge.test.js`
- `tests/server/vncBridge.test.js`
- `tests/server/gateway.test.js`
- `tests/server/toolbox/codingSandbox.toolbox.js`
- `tests/server/codingHandoff.test.js`
- `tests/server/webToolChecks.test.js` and `tests/server/botAgentContent.test.js` (a bot opens a file on its screen with
  `open_on_screen`, and is never told its office apps have no window)
- `tests/server/chatComputers.integration.test.js`
- `tests/server/computerPlaces.integration.test.js`
- `tests/server/chatComputersPort.integration.test.js`
- `tests/client/chatComputers.vitest.js`
- `tests/client/liveControl.vitest.js`
- `tests/e2e/chat-computers.spec.ts`
- `tests/e2e/live-screen.spec.ts`
- `tests/server/computerManager.test.js`
- `tests/server/ordinaryBrowser.test.js`, `tests/server/clickDirectly.test.js`, `tests/server/personTyping.test.js`,
  `tests/server/typedTextChrome.test.js` (D-310)
- `tests/server/computerTime.test.js`
- `tests/server/xtermWindow.test.js`
- `tests/server/standInDesktops.test.js`
- `tests/server/resilience.integration.test.js`
- `tests/server/browserState.test.js`
- `tests/server/restoredApps.test.js`
- `tests/server/restoredBeforeSandbox.test.js`
- `tests/server/toolbox/desktopApps.toolbox.js`
- `tests/server/toolbox/desktopFreeze.toolbox.js`
- `tests/server/computerStarts.integration.test.js`, `tests/server/computerStartRetry.test.js`,
  `tests/server/computerStartFailures.test.js`, `tests/server/computerStartPhasesChrome.test.js`,
  `tests/client/computerStart.vitest.js` (D-280)
- `tests/server/computerPasteChrome.test.js`, `tests/client/computerPaste.vitest.js` (D-282)
- `tests/server/computerSleepRoute.test.js` (Turn off: refused while someone else drives it, the mark set, cleared by a
  Turn on or a start, and a screen's own wake refused), `tests/client/chatComputerPower.vitest.js` (Classic's panel and
  live view), `tests/client/liveViewPower.vitest.js` (the big view's Make small and Turn off),
  `tests/client/sharedComputerScreen.vitest.js` (one stream and one screen however many views; no new ticket moving
  between them), `tests/e2e/computer-power.spec.ts`
- `tests/server/computerRouteRefusals.test.js`, `tests/server/computerResetAll.test.js`,
  `tests/server/computerUploads.test.js`, `tests/server/leaderComputer.integration.test.js`
- `tests/server/computerFreeze.test.js`, `tests/server/computerHold.test.js`
- `tests/server/computerStartPutAway.test.js` (a start under way when its server stops, or another computer needs room),
  `tests/server/computerFeatureRoutes.test.js` (the routes on the capability the feature builds: Settings → Reset)
