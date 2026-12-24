// What a copy built on Mercbot adds to screens Mercbot owns, each list empty here. Such a copy replaces this file whole.
// Every entry has the component that shows it, or what it does, and, when it isn't for everyone, `visible`: an async
// function answering whether the person sees it. Its screen asks it as below; a failed answer hides the entry until the
// next time.
// - settingsSections: Settings sections, each { value, title, icon, component, visible, after, art } (`art`: a drawing
//   Mercbot's own names, or a component of the copy's own for its tile in amazing mode's Settings card). One whose `value` is
//   one of Mercbot's own sections takes that section's place (Mercbot's own shows while it's hidden); the others are
//   listed right after the section `after` names, else after Mercbot's own. Settings asks each section's `visible` once,
//   the first time it opens; one with `visible` also opens by name, by its address (?settings=<value>) and from the
//   search palette when it answers yes, and is All settings when it answers no (useShellDialogs.js asks it, once, the
//   first time one of those needs it). The section's component gets the `failure` and `notify` listeners Mercbot's own sections
//   get.
// - templateParts: parts shown on a team template's page, under its badge, to someone signed in, each
//   { component, visible }. The page asks `visible` once per template; the component gets the `template`.
// - accountMenu: items of the account menu, each { title, icon, place, run, visible }: `place` "menu" puts it in the
//   menu, before Help and support; "support" in Help and support, after Mercbot's own items; "foot" at the menu's foot,
//   after Settings. Choosing it closes the menu and calls `run()`. The menu asks `visible` once, the first time it opens.
// - generalActions: buttons beside Your account in Settings → General, each { title, confirm, run }: pressing it
//   calls `run()`, once the person has confirmed when `confirm` ({ title, label }) says what to ask.
// - shellParts: components the app's shell shows, each { component, place }. Without a `place`, beside its own dialogs:
//   each gets the open `chat` (or null), the amazing place open (`place`, amazingPlaces.js: "own" for the person's own
//   chat with Mercbot, "den", "quiet", "room", or "" outside amazing mode) and the shell's `notify` (a short
//   confirmation) and `failure` (a message, then its cause) listeners, and may use the chat (shellChat.js), whose
//   holdKeys keeps the shell's shortcuts waiting while the part's dialog is open. With `place` "notice", above the open
//   chat's composer: each gets `pulse`, the open chat's message count, which changes as its messages come, and may emit
//   `open-settings` with a Settings section's `value` to open it.
// - beforeShell: reads a home's page waits for before it shows the shell, each an async function, started with the
//   home's chats and waited for with them, its loading surface staying meanwhile (shellChat.js beforeShell), so a shell
//   part can know what to show from its first frame. The home is the page's (homeApi.js currentHome()); a read that
//   fails doesn't hold the shell.
// - helpPageTools: tools after a help page's own (Copy for AI, Plain text), each { component }; it gets the `page`,
//   { slug, title, group }.
// - aboutUpdates: what Settings → About says about keeping this copy up to date, in place of Mercbot's own line, or null
//   for Mercbot's own.
// - appParts: parts shown at the end of an app's Overview (behind an app), each { component, visible }. The panel asks
//   `visible` once when it opens; the component gets the app as `loaded` and the home's slug as `home`, and may emit
//   "failed" (a message for the snackbar) and "narrowed" (a new live version), which the panel passes on. This is also
//   where an action on the app itself goes (D-226).
// - messageActions: items at the end of a message's menus (its right-click menu and its More), each
//   { title, icon, shows, run }. `shows(message, { chat, me })` answers at once whether the item is on that message's
//   menus (without it, it is on every message's); choosing it calls `run(message, { chat, me })` (D-226,
//   addedActions.js).
// - personActions: actions at the top of a person's card, never on the person's own card, each { component }. The
//   component gets the `person` as the home has them ({ id, name, role }), and may use the chat (shellChat.js), as
//   botActions' do (D-226).
// - pageActions: items at the end of a web page's More menu (beside Versions and Download a copy), each
//   { title, icon, shows, run }, given the page as { botId, chatId, path, title }, as messageActions are given a message
//   (D-226).
// - pageShareParts: parts shown in a web page's Share, under who in the home can open it, each { component, visible }.
//   The Share asks `visible` each time it opens; the component gets the page's `botId`, `chatId` (the chat whose page it
//   is, or null) and `path` and may emit `copied` with a short confirmation to show.
// - botActions: actions at the top of a bot's card (in a direct chat's details, and beside any chat), each
//   { component }. The component gets the `bot` as the home has it, and may use the chat (shellChat.js).
// - messageCards: cards for kinds of message Mercbot doesn't show itself, each { kind, component }. The component gets
//   the `message` and the `chat` that shows it, and may use the chat (shellChat.js).
// - introSlides: whether a person's first visit to their first home shows Mercbot's intro slides before the shell
//   (true), or goes straight to the shell (false), for a copy whose own first-run screens take their place (D-142).
// - peopleActions: the People section's + in the sidebar, at most one, { component, visible }. The shell asks
//   `visible` once when the sidebar opens; the component gets `homeName` and renders the + itself, with its own dialog
//   (the + is `<v-btn icon="$add" variant="text" size="small" density="comfortable" aria-label="...">`, as Rooms' and
//   Bots' are). Without one, People has no +.
// - amazingPocket: tiles at the foot of Mercbot's pocket in amazing mode (his one menu, MercbotPocket.vue), each
//   { title, component, visible, art }. The pocket asks `visible` as it shows; picked, the shell shows the component
//   as a card (MercbotAmazingCards.vue), open through its v-model, passing on its `failure`. `art`, when given, is the
//   tile's drawing, a component with no props drawn in a 64px square as Mercbot's own (MercbotMenuArt.vue); without it,
//   the tile has Mercbot's drawing for a copy's own. The copy's Sign out is its
//   `accountMenu` "foot" items, which the pocket shows as well.
// - reportProblem: what Report a problem does where a chat's computer is taking longer than usual to start, or didn't
//   (D-280): a function given the report's words (the chat, the step it was at, the time since it began and what it
//   failed with), such as a copy's feedback form opened with them; null for Mercbot's own, which opens its help on a
//   computer that won't start.
// - spendingActionSection: the `value` of the Settings section the account menu's Spending box opens for the action a
//   copy names in the month's summary (its plan, say): "usage", Spending, for Mercbot's own. See spending always opens
//   Spending. A section with `visible` opens when it answers yes, else All settings (useShellDialogs.js). A copy still
//   naming the seam's old name, creditSection, stops the menu, naming the new one.
// - answerAsk: what pressing the button on a card for what refused work needs does (D-281: a copy's refusal with an
//   `ask`, meter.js refuseWork), an async function given { code }, the ask's code; once it resolves the card says it's
//   done and the bot tries again, and if it throws the card stays open, saying it didn't go through. Mercbot refuses no
//   work this way, so its own does nothing; a copy without one answers the card at once (MercbotAskCard.vue).
// - amazingSetup: whether amazing mode brings a home's owners and admins the setup cards in Mercbot's chat (Pick apps,
//   Pick your crew: MercbotSetupCards.vue, plan item 13), once per device, while the home has no bot but its main one;
//   true for Mercbot's own. A copy whose own setup takes their place leaves it out, or says false. The menu's Add apps and
//   bots and Mercbot's show_card setup bring them again, to whoever runs the home.
// - amazingSetupCards: a copy's own cards after the setup cards, each { title, component, visible }: once the person
//   presses Done on the setup cards, the shell shows the first whose `visible` answers yes (one without it always does),
//   as the pocket's `amazingPocket` cards show: the component as a card, open through its v-model, passing on its
//   `failure`. Mercbot's own has none.
export default {
  settingsSections: [],
  templateParts: [],
  accountMenu: [],
  generalActions: [],
  shellParts: [],
  beforeShell: [],
  helpPageTools: [],
  aboutUpdates: null,
  appParts: [],
  pageShareParts: [],
  botActions: [],
  messageActions: [],
  personActions: [],
  pageActions: [],
  messageCards: [],
  peopleActions: [],
  amazingPocket: [],
  reportProblem: null,
  spendingActionSection: "usage",
  answerAsk: async () => {},
  introSlides: true,
  amazingSetup: true,
  amazingSetupCards: []
};
