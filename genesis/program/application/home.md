# Private home

This boundary gives a signed-in person a responsive starting point and access
to account controls.

## Sources

- `src/pages/index.vue`
- `src/pages/w/[workspaceSlug].vue`
- `src/pages/w/[workspaceSlug]/index.vue`
- `src/components/mercbot/MercbotHomeSwitcher.vue`
- `src/components/mercbot/MercbotShellLoading.vue`
- `src/components/mercbot/MercbotCountryStep.vue`
- `src/components/mercbot/MercbotCountryAsk.vue`
- `src/components/mercbot/countryStep.js`
- Main: `src/components/mercbot/MercbotShell.vue`
- `src/components/mercbot/useChatMessages.js`
- `src/components/mercbot/useChatWork.js`
- `src/components/mercbot/useChatEvents.js`
- `src/components/mercbot/useDrafts.js`
- `src/components/mercbot/useOnboarding.js`
- `src/components/mercbot/useChatActions.js`
- `src/components/mercbot/useCardActions.js`
- `src/components/mercbot/openedOnce.js`
- `src/components/mercbot/useNewBot.js`
- `src/components/mercbot/usePaletteRunner.js`
- `src/components/mercbot/composerPlaceholder.js`
- `src/components/mercbot/chatView.js`
- `src/components/mercbot/messageAuthors.js`
- `src/components/mercbot/MercbotIntro.vue`
- `src/components/mercbot/MercbotChatPanel.vue`
- `src/components/mercbot/useComposerTokens.js`
- `src/components/mercbot/useComposerLines.js`
- `src/components/mercbot/useComposerKeys.js`
- `src/components/mercbot/useComposerFiles.js`
- `src/components/mercbot/fileDrop.js`
- `src/components/mercbot/useChatScroll.js`
- `src/components/mercbot/useSelectionPill.js`
- `src/components/mercbot/useDictation.js`
- `src/components/mercbot/useFindInChat.js`
- `src/components/mercbot/MercbotCallBar.vue`
- `src/components/mercbot/voice.js`
- `src/components/mercbot/MercbotTimeline.vue`
- `src/components/mercbot/messageMenus.js`
- `src/components/mercbot/MercbotAvatar.vue`
- `src/components/mercbot/richText.js`
- `src/components/mercbot/MercbotNewBotDialog.vue`
- `src/components/mercbot/avatarShapes.js`
- `src/components/mercbot/avatarSparkles.js`
- `src/theme/palettes.js`
- `src/components/mercbot/shellChat.js`
- `src/components/mercbot/MercbotSearchPalette.vue`
- `src/components/mercbot/paletteEntries.js`
- `src/components/mercbot/botsApi.js`
- `src/placement.js`
- `src/placementTopology.js`
- `src/components/mercbot/builderBot.js`
- `src/components/mercbot/accent.js`
- `src/components/mercbot/MercbotTimeline.css`
- `src/components/mercbot/MercbotTimelineCards.css`
- `src/components/mercbot/MercbotChatPanel.css`

## Public contract

Mercbot has no sign-in page and no signed-out front page (`genesis/program/authentication/accounts.md`): its key opens
it and signs its one person in (D-81). A copy built on Mercbot that has people sign in replaces `/` with its own page.
The shell itself is private. It shows one
home at a time at `/w/<home>`; `/` opens the home used last (else the first). The home used last, the chats' unsent
drafts and an app form's remembered values are kept in this browser, and signing out forgets them, with the account
JSKIT's sign-in screen remembers unless the person chose Remember me on this device (`signOutForgets.js`, D-284,
`genesis/program/authentication/accounts.md`);
and a home the person doesn't belong to shows a not-yours card that offers their own homes ("Open one of your homes:";
with invitations on, "Ask someone in it to invite you, or go back to a home you're in."). While the homes load, `/` and a home's address show
the shell's loading look (the background and the sidebar's column, `MercbotShellLoading.vue`), never a blank page, as
the home's first page does while its chats load; a chats read that fails says "Mercbot couldn't load your chats." on
that look, with Try again. A person in no home makes their first one there (D-295, `MercbotFirstHome.vue`, `genesis/program/homes/homes.md`):
their name, where they are, then the home's name and its address, for good, and goes into it.
**Where are you?** (`MercbotCountryStep.vue`, `countryStep.js`; the country itself is
`genesis/program/account/country.md`'s): right after the person's name on the start page, in Classic and amazing mode
alike, Mercbot asks "Where are you? I'll keep things local for you." with a searchable list of every country, named in
the person's language and pre-chosen from the browser (`guessCountry`), and beneath it "Your currency", every currency
the browser knows with the country's own first, which follows the country until the person picks one. Next refuses in
place a missing country ("Say which country you're in.") or currency ("Choose your currency."). Create home saves the
country (`PUT /api/account/country`), then the currency as the account's preferred one (JSKIT's preferences, `currencyCode`
alone), before the home is made, so the home starts in it; a country the server refuses is said at its step. **Asked
before anything else:** a home's page reads the person's country once for the page load, with the homes (`readCountry`,
kept for the page, so changing home never reads it again, and Preferences' and Mercbot's changes keep it up to date), and
someone with none (in a copy with invitations, someone who joined by one never saw the start page) gets
`MercbotCountryAsk.vue` in place of the home, in Classic and amazing mode alike: Mercbot, the same field and currency,
and Save, with no Not now or close; the currency is pre-chosen from the country only while the account's is still
JSKIT's default USD, else theirs is shown and kept. Saved, the home opens. An app's page in a frame of a home's page (`?in=panel`), already past
it, never asks; one visited as a page of its own does. The home layout joins JSKIT's navigation
trail (D-64): its inner pages (Apps, an app, a table, Files) declare their parent in route meta and show
shell-web's Up arrow first in their own top bar, which an app makes its close (D-106,
`genesis/program/apps/screens.md`), and the chat, the home's top-level page, has none. Ctrl+[ does what the arrow does,
or a page's close (`useShellPageClose`) where it has one, as an app's.
In-app links are resolved by `usePaths().page()`. The switcher at
the top of the sidebar lists the person's homes, each with their role only when their roles differ between homes (`switcherRole`), and Create a home opens New home
(`MercbotNewHomeDialog.vue`): its name and its address, for good (D-109, D-295), and it opens on the person's welcome chat there. A person with
no chats in a home sees the intro slides (each said to a screen reader as it comes, "Slide 2 of 3: …"; Previous on the way back to the first gives
its focus to Next; fitted to a phone) and a short transition while their welcome chat is made
(`genesis/program/bots/onboarding.md`), unless a copy built on Mercbot has first-run screens of its own
(`extensions.js` `introSlides: false`, `shellChat.js` `showsIntroSlides`, D-142); everyone else lands in the Mercbot shell on their chats. The shell waits on
the page's loading surface, with the chats, for any read a copy built on Mercbot asks for before it (`extensions.js`
`beforeShell`, `shellChat.js` `beforeShell`), so the copy's shell parts know what to show from their first frame; a
read that fails doesn't hold it. The client waits
each onboarding step's delay, then asks the server to advance; a reload resumes at the pending step.

The chat shows rich bot replies (markdown with raw HTML disabled), accent
user bubbles, timestamps after 20-minute gaps, a "new" divider above unread
messages, routine event lines, a "Learn from the recording" chip on the
taught-task message, skill links that open the skill in Connect accounts, a link into a connected app as a chip with
its logo (served by Mercbot) and any other link as its words alone (no site icon is fetched, so opening a chat
contacts no linked site); an event line's or a Drive file's link from outside opens only when it is http or https,
anything else showing its words with no link (`MercbotTimeline.vue` `webLink`, the server keeping the same check), and in
a chat of several people or bots (`messageAuthors.js`) the person's own messages on the right and everyone else's on
the left, each run of one author's bubbles with their name above the first and their face (a bot's) or initials (a
person's) beside the last, the name they wrote under once they've left (R2), mention tokens, a status line showing
the working bots, and an @ menu (the person's apps in every chat, and in a chat of several everyone, the chat's other
people and its bots; D-114) whose choices stay
in the message box as one-piece tokens, reactions, hover actions (react,
reply, more) beside the bubble at every width, so nothing but "Not sent." ever
takes a line under a message (a message refused says the server's words, as do a reaction, a card's answer and
the other chat actions, `accountApi.js` `saidByServer`; a card answered twice before the server has the first sends
once, and a request's Cancel is asked once), right-click menus (on a message Reply and Copy, with Copy reference only on a reply that failed with a reference, copying the Ref its line shows (`referenceOf`),
under a row of six reactions on a bot's or another person's; on a picture or chart Copy image, as PNG (a `data:` or `blob:` picture as it is, any other through `serverUrl`, so
inside a phone app another site's picture is never fetched with the app's sign-in, D-251 amended), and Save
image; a link or selected text keeps the browser's own menu; each menu takes the keyboard as it
opens, holding an arrow typed before it shows for its first or last row, and gives focus back as it closes), a growing composer with attachments (each a file card whose remove cross shows on hover or focus, and always on a
touch screen, `@media (hover: none)`) and quote tokens (its lines counted at the width the field has beside its buttons, again as its text or its laid-out width changes, and once more as it moves above its buttons or back, `useComposerLines.js`; its mention and skill tokens drawn by a layer behind the masked field with the field's own glyph widths), find in chat
with highlights, an add-to-chat pill for selections, and a microphone error
popover. A screenshot from the chat's computer whose picture didn't load says "This screenshot couldn't load." in its
tile. Scrolled up, the chat stays where it is as messages arrive: the
round scroll-down button turns into an "N new messages" pill counting what came after the
last message the reader had (not their own messages or time stamps); the pill goes down to
the newest, its × dismisses it, and sending always goes down; it glides, or jumps at once under reduced motion. While a bot works, a status line says the step its run is on
("Opening facebook.com…", "Still waiting for facebook.com to open (1 min)…", "Reading the page…", "Writing the reply…",
D-155) on every page of everyone in the chat, also one opened mid-run, and the bot's
avatar changes expression (attention, thinking, working, concentrating, happy). In a chat with several people, where
a bot may stay quiet (R3, D-129), the sender's page shows a bot working only once the server says it started
(`useChatWork.js` `requestReply` `untilStarted`, `workStarted`). The reply request's answer adds only the messages the
page doesn't have yet: one the chat's news brought first may have changed since (a card answered while the answer was on
its way), and stays as the page has it. Everyone else in the chat sees it too (`working`
events, `useChatEvents.js` `onWorking`; `useChatWork.js` `chatFromServer` for a page opened, or back, mid-run): the
step with the working bots' faces until the last of them stops (several take turns on it, each its name and its own
step, or "Thinking it over" until it names one: `MercbotStatusLine.vue`, `tests/client/statusLineTurns.vitest.js`; a
bot another asked that isn't in the chat, whose `working` events carry `askedBy`, shows with its own face from the home's
bots and its name beside its step even alone, "Learner, asked by Mercbot", as the timeline names its lines:
`messageAuthors.js` `workingFaces`, `useChatWork.js` `askedByChat`, `tests/client/statusLineAskedBot.vitest.js`; a page
opened mid-run, whose chat read names only the chat's own bots working, shows it from its next step's event), "Thinking it over" until the first step is named, its words rolling through other thinking words ("Pondering",
"Mulling it over"…, `thinkingMotion.js` `useThinkingWords`, D-228) while the screen reader hears it once. Under the composer a line says who can read the chat
(`chatView.js` `readersLine`): "Everyone in <home> can read this · Chef remembers it" in a Public chat, naming its
bots, which remember it (D-113; "Chef, Ada and 2 more remember it" past three, no second part with no bots; "Everyone
can read this" on a phone), "Only <names> can read this" in a Private one ("Only this chat's members
can read this" past four; on a phone "Only you and Remy" while it fits 22 letters, else "Only its members"); a direct chat is Private, its line naming the two of them. The first time a person is in a
Public room a notice says "This room is public. …" ("… For something only some of you should see, start a private
room.") with Got it. While a question card waits for the person looking, the composer's placeholder invites an answer.
Avatars (D-44) are clouds, never balls, each shape with its own kind of manga
eyes; the eyes never blink: the irises glance around inside them, and while a bot thinks or works on a reply its
face plays tricks, a backflip, a spin, a bounce, a wobble, a twirl or a hop, never the same twice in a row and none
with reduced motion (`thinkingMotion.js` `useFaceTricks`, D-228). Every moving part of a face (an iris, a twinkling
sparkle, the asleep "z", a trick) is a layer of its own moved by transform or opacity alone, the face's paint is
contained in its box, an idle face's glances are one animation each on its irises' one layer (both eyes' irises),
changing nothing on the face (no class, attribute or style) and with nothing running between them, idle faces
rest (eyes centred, nothing moving) a minute after the last input in the tab and glance again on the next, and nothing
moves while the tab is hidden; the status line's shimmer, the listening mic's pulse and a found message's ring move the
same way (D-44 and D-228, amended 2026-12-06 and 2026-12-07; `tests/client/avatarGlances.vitest.js`, `tests/e2e/idle-cpu.spec.ts`). A mark too small for a bot's own face (the 👀 "seen"
reaction, a bot mentioned in a reply) and the bot and reaction icons (`$smartToy`, `$mood`, `$addReaction`) are a tiny
cloud with big manga eyes (`tinyCloud.js`, `MercbotTinyCloud.vue`, D-229). The composer's + offers Take a photo on a
phone or tablet, a camera view inside the page (`MercbotCameraDialog.vue`, `useCamera.js`), so Android never closes
the page behind its camera app; a camera that didn't start says why, with Try again, and Switch camera wears a
camera-switch icon. A page that starts again while Attach files' chooser was open, or before a photo it gave was sent,
says once that the photo didn't arrive, with Take a photo on a phone or tablet (`lostPhoto.js`, D-230). Inside a
phone app the + uses the phone's own sources instead (JSKIT uploads' native source, as the app installed them): Attach
files its files picker, several at once, Take a photo its camera and Scan a document its document scanner, one each;
what is picked is attached as a chosen file is, a pick that failed says why in its own words (else "That didn't work.
Try again.") and a cancelled one attaches nothing. The home's Builder alone wears a propeller beanie (`builderBot.js`, updated when another bot becomes the Builder). The
favicon, Mercbot's logo, is its own orange cloud.

Add bots (D-109, which was New bot) opens from the sidebar's Bots + ("Add bots"), Ctrl+Alt+N or the search
palette, or from a template's link (`?template=`, with that template chosen): Describe what you need (Suggested bots), or choose yourself, One bot or A ready-made set. One bot asks "What will it do?" (the General
helper, your home's templates, Mercbot's templates with an Area menu, and Describe the bot you need when nothing fits;
D-98), a chosen template shown whole, then a live preview, a name, 28 clouds plus Mercbot's own
fixed-orange cloud and the 11-colour palette (random on open, preferring a
colour and cloud no bot in the home has; a library template's own to start). One bot joins the home and opens the
person's direct chat with it, where it has said hello; a ready-made set or Suggested bots join the home, under Bots,
and make no chats (`useNewBot.js`); a bot the server refuses to make (a template gone, a colour not offered) says why in
the server's words. Question cards can be multi-select with
Done; picks take the bot's colour (blue for black bots), mixed darker or lighter in 5% steps until it has 4.5:1
contrast (`accent.js`).

Voice uses the browser's own speech
recognition (Chrome, Edge and Safari; they may send audio to the browser's speech
service) and speech synthesis; there's no server speech service.
- **Dictation:** clicking the mic, or pressing Ctrl+D, toggles listening. Holding
  either one talks until release. While listening, the mic is red and the heard
  words appear live in the message box, after any text already there. A second press, or a release after holding,
  while the microphone is still being checked stops it, so two presses never start two listenings.
- **Voice conversation (a direct chat only, `useDictation.js` `canCall`):** the call bar appears under the header
  chip. It connects by checking the microphone chosen in Settings, then takes turns:
  - it listens until you stop speaking, then sends what you said as an ordinary
    message;
  - it shows "thinking" until the reply arrives, then reads the reply aloud (tapping
    the avatar interrupts) and listens again; a reply that fails ("<Bot> couldn't answer", with the server's reason
    when it gave one) or words that didn't send ("What you said didn't send.") are said beside Listening, and it
    listens again.
- **Call bar controls:** captions show the words, mute pauses listening, and the gear
  picks the voice and speed (kept on the device). A call muted while the bot replied waits, Muted, and listens again
  once unmuted; a call ended while the microphone was still being checked leaves nothing listening.
- **Ending:** posts a "Voice conversation" event line with the duration
  (`POST /api/w/:workspaceSlug/chats/:chatId/bots/:botId/voice-call`).
- **Errors:** a missing, refused or unsupported microphone shows a popover saying so.
  The call bar stays in its connecting state for about 0.75s first.

## Proved by

- `tests/client/firstHomeCountry.vitest.js`
- `tests/client/countryAsk.vitest.js`
- `tests/e2e/country-first.spec.ts`
- `tests/e2e/help.spec.ts`
- `tests/e2e/new-bot.spec.ts`
- `tests/client/finalSweep.vitest.js`
- `tests/e2e/final-sweep.spec.ts`
- `tests/client/chatTimeline.vitest.js`
- `tests/client/statusLineTurns.vitest.js`
- `tests/client/statusLineAskedBot.vitest.js`
- `tests/client/outsideMarkup.vitest.js`
- `tests/client/chatComposer.vitest.js`
- `tests/client/chatPhoneSources.vitest.js`
