# Mercbot UI style: "Quiet Desk" (working name)

Mercbot's own visual style, written as rules a person or an AI can check on a screen. It is not Material Design 3,
although its colours come from JSKIT's generated Material 3 colour roles. When building or changing a screen, this
guide takes precedence over JSKIT's Material 3 guidance. It was measured from source and then on the running app at
1280 and 390px wide, light and dark (2026-11-25); where the two differed, the running app's values are written here.

Counts in brackets are how often a value occurred in the component styles (`src/components/mercbot`,
`src/components/apps`, `src/components/help`, `src/styles`) when the guide was written; they show what was usual, not a
target. Where a screen still differs from a rule, the rule holds and the screen is changed when it is next touched or
in a UI pass.

## 1. Colour

- **Roles only.** Every UI colour is a theme role written `rgb(var(--v-theme-<role>))` (or `rgba(...)` for a tint).
  The roles are generated for light and dark from one seed, `#0B6DD3` (`src/theme/index.js`, through
  `createMaterialVuetifyOptions` in `src/main.js`). No hex colour in a component.
- **The accent is the open bot.** `primary` and `on-primary` are the open bot's colour and white
  (`src/components/mercbot/accent.js` `resolveAccent`, applied by `useShellTheme.js`). For a black bot, or with the
  Accent setting on black, `primary` draws `#1C1C1C` in light and `#F5F5F5` in dark, and the person's own bubbles are
  `inverse-surface` (`#2E3036` light, `#E2E2E9` dark).
- **Outside the shell** (the sign-in pages, and any page without a home's shell) there is no open bot: `primary` is the
  seed's generated primary, `#405F90`. Your account is the exception: it wears the home's look, the home's primary
  and surfaces (`src/components/account/accountTheme.js`).
- **Link blue stays put.** The `link` role is for links (a plain link takes it from `a` in `src/styles/mercbot.css`), a switch that is on and a black bot's chosen options
  (`accent.js` `choiceColor`), whatever the accent. It is generated from `#0B6DD3` and draws `#005DB7` in light and
  `#A9C7FF` in dark.
- **Content colours are content.** Bots', homes', apps', charts' and avatar art's colours come only from
  `src/theme/palettes.js`, used as they are in light and dark, and never for chrome (buttons, borders, backgrounds).
- **Catalogue tiles are the makers' colours.** Connect accounts' tiles (`plugins/*/plugin.json`, `plugins/coming-soon.json`,
  drawn by `MercbotPluginLogo.vue`) are the one content colour from outside `palettes.js`: a tile with its maker's mark
  keeps the maker's brand colour. A tile without one draws a white glyph, which reads at 4.9:1 or more on its colour,
  the bar `APP_COLOURS` keeps; a colour lighter than that takes the `APP_COLOURS` entry nearest it
  (`tests/server/catalogueTiles.test.js`).
- **Surfaces.** The page is `background` (`#F9F9FF` light); the sidebar sits on `surface-container-low` (`#F3F3FA`)
  with a 1px `outline-variant` right border; panels, the bot side of bubbles and fields sit on `surface` or
  `surface-variant`, which draws a neutral grey (`#F0F0F0` light, `#1F1F1F` dark); neutral buttons and hover fills
  use `surface-container-high` (hover: `surface-container-highest`) (`src/styles/mercbot.css` `.mb-set-pill`,
  `MercbotIconButton.vue`).
- **Borders separate.** A surface is set apart by `1px solid` `outline-variant` [113]; `outline` only for a focused
  or stronger edge [6] (`MercbotChatPanel.css` `.mb-composer--focused`).
- **Filled buttons** are the pill (section 6): `neutral` on `surface-container-high`, `dark` for the main action on
  `inverse-surface` with `inverse-on-surface` text, `danger` on `error` with `on-error` text.
- **Disabled**, in every tone: the fill is `on-surface` at 12% and the text `on-surface` at 38% (a switch: its track at
  12% and its knob at 38%), never the control faded by its opacity.
- **Secondary text** is `on-surface-variant` (hints, captions, timestamps, section titles).

## 2. Type

- **One font:** the system UI stack, `system-ui, -apple-system, "Segoe UI", Roboto, Ubuntu, Cantarell, "DejaVu Sans",
  sans-serif`, for body text and headings alike: the theme (`src/theme/index.js`) gives it to JSKIT's material-web as
  both of Material 3's typefaces (`typography.brand` and `typography.plain`), in place of JSKIT's Roboto Flex, so each
  light and dark scheme declares it as `--v-font-heading` and `--v-font-body` wherever its class is: `<v-app>`, each
  dialog and menu, and an app's own theme (`tests/e2e/theme-font.spec.ts`). A font set on `:root` alone reaches only
  the page's plain text: the scheme's class declares the two variables again on `<v-app>` and on each overlay.
- **Sizes in px, on this scale only**, set in a component's own CSS or with the scale's classes in
  `src/styles/mercbot.css` (`.mb-text-11`, `-12`, `-13`, `-14`, `-15`, `-18`, `-22`, and `.mb-text-strong` for 600).
  No Material type classes (`text-body-small`, `text-title-large`, ...), and none of Vuetify 2's (`text-h6`,
  `text-subtitle-1`, `text-body-2`, `text-caption`, ...), which Vuetify 4 doesn't define, so they do nothing
  (`tests/server/typeScale.test.js` reads every screen's template for both):
  - 11px: the smallest labels (badges, counts) [14].
  - 12px: secondary text, captions, tooltips, hints, section titles [122]; 16 to 18px line height.
  - 13px: ordinary UI text, buttons, rows [213]; with 18px line height.
  - 14px: message and reply text, 22px line height (`.mb-rich`, `src/styles/mercbot.css`) [96].
  - 15px: a chat's name in its header chip (`.mb-chip__name`, `MercbotChatPanel.css`) and list names [26], the
    sidebar's rows (`.mb-row__name`, `MercbotSidebarRow.vue`) and their rename field included.
  - 16 to 22px: page and section titles [23 in all]: 18px for a section's title, 22px for a page's. A dialog's
    title is the frame's own (section 6).
- **Weights:** 400 regular and 600 for emphasis. 700 only for headings inside a bot's reply (`.mb-rich h1..h4`,
  14px/700, the same size as its text). No 500.
- **Overflow:** names and one-line labels truncate with an ellipsis (`overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap`), never wrap, in rows, chips, menus and headers. Inside an app's screens it is the other way
  round for its list items, choices, options and filter chips: their words wrap and are never cut (D-279, section 6).

## 3. Spacing and density

- **Steps of 2px**, mostly 8, 6, 4, 12 and 10: `gap` 8px [104], 6px [57], 4px [49], 12px [39], 10px [37], 2px [28].
- **Dialogs** pad 24px [9]; cards and panels 16px [6]; pills 0 14px; the header chip 0 12px 0 10px.
- **Compact rows:** sidebar rows are one line, 32px high, with a 24px avatar (`MercbotChatList.vue`), 2px apart
  (`.mb-rows`); section headers 24px high, 12px text (`MercbotChatList.css` `.mb-header`).
- **Control heights:** pill buttons 30px; the header chip and surface icon buttons 40px; the account button 36px; the
  composer at least 44px (56px as it draws with one line); switches 20px high, 36px wide (`MercbotSwitch.vue`).

## 4. Shape

- **Three radii for rectangles:** 8px small (chips, fields, tooltips, small buttons and tiles), 12px medium (popovers,
  menus, hover cards, cards, panels), 16px large (dialogs, message bubbles). A rectangle takes the radius of what it
  is, from that list; one written 10 or 14px today moves to the one its kind names.
- **Pills are half their height:** 30px pill buttons have 15px corners, the 36px account button 18px, the 40px header
  chip 20px, a 22px badge 11px, the composer half of its drawn height while it is one line (`.mb-set-pill`,
  `.mb-account`, `.mb-chip`, `.mb-composer`; grown past one line it is a 16px rectangle, section 6). The person's own
  message bubble is a pill while it is one line (18px corners on 36px).
- **Circles** (`50%`) for avatars, badges and dots [51].
- **Keycaps keep 4px corners**, a named exception to the three radii: a key drawn as a key (`kbd`: the keyboard
  shortcuts sheet, a sidebar row's number hint, the selection pill's, a tooltip's keys) is never a chip or a pill.
- Fixed points: the shared dialog 16px, square when full-screen on a phone (`MercbotChangeTemplateDialog.css`
  `.mb-ctemp`); popovers, menus and hover cards 12px (`src/styles/mercbot.css` `.mb-popover`, `.mb-hover-card`);
  tooltips and Vuetify chips 8px.

## 5. Depth

- **No Material elevation levels.** Two shadows only, both in `src/styles/mercbot.css`:
  - `--mb-shadow-soft` (`0 2px 8px` shadow at 8%): things that float over the chat itself: the header chip, the
    composer [10].
  - `--mb-shadow-popover` (`0 4px 12px` at 12%): tooltips, popovers, menus, hover cards, the phone's drawer [13].
- Everything else is flat and separated by its 1px `outline-variant` border or by surface tone.

## 6. Components

- **Header chip** (`MercbotChatPanel.vue` / `.css` `.mb-chip`): the open chat's avatar, name (15px) and a one-line
  subtitle (Public or Private and who's in it) in a 40px pill on `surface`, 1px `outline-variant` border,
  `--mb-shadow-soft`, centred above the chat; the whole chip opens the chat's details, and a 16px `$info` icon at its
  end says so. Beside it a room's Invite pill (or, in a private chat, the 40px surface icon button Continue with
  others…) and, in a room the person may leave, the outlined Leave room pill. On a phone the header's title opens the
  details, and a 40px `$info` icon button, Chat details, does too.
- **Pill button**: every filled button. One shared component, `MercbotPill.vue` (`tone`: `neutral`, `dark`, `danger`;
  its look is `.mb-set-pill` in `src/styles/mercbot.css`), 30px high, 0 14px padding, 15px corners, 13px/400 text,
  in three tones: `neutral` (`surface-container-high`), `dark` for the main action of a form or dialog
  (`inverse-surface` / `inverse-on-surface`) and `danger` for a destructive one (`error` / `on-error`). Disabled as in
  section 1. Its copies (`.mb-set-pill` in `src/styles/mercbot.css`, `.mb-ctemp__button`, `.mb-tdraft__button`,
  `.mb-discussion__button`, the 34px one in `MercbotPageWebsite.vue`, the outlined `.mb-chat__leave`) all use it.
- **Low-emphasis actions** are `v-btn variant="text"`. No `flat` or `tonal` `v-btn`.
- **Icon buttons** (`MercbotIconButton.vue`): circular, with a tooltip naming them; tones: `surface` (`surface` fill,
  1px `outline-variant` border), `secondary` (`surface-container-high` fill), `bare` (transparent). Sizes are Vuetify's
  (default 40, `small`, `x-small`), never a fixed height.
- **Message bubbles** (`MercbotTimeline.css`): a bot's on `surface-variant` with a 1px `outline-variant` border, 16px
  corners, 6px 12px padding, at most 560px wide; the person's own on the accent with a transparent border and 18px
  corners.
- **Composer** (`MercbotChatPanel.css` `.mb-composer`): a pill on `surface`, at least 44px high, 1px `outline-variant`
  border (`outline` when focused), `--mb-shadow-soft`; **+** at the start, the send button at the end as a filled
  circle. Once its text grows past one line, the text above the buttons (`.mb-composer--stacked`), it keeps 16px
  corners, the large radius, rather than staying half its height.
- **Rich text** (`src/styles/mercbot.css` `.mb-rich`): 14px/22px, paragraphs 10px apart, quotes with a 2px
  `outline-variant` left rule, links in `on-surface` underlined in `outline-variant`.
- **Switch** (`MercbotSwitch.vue`), everywhere a setting turns on and off: a 36 by 20px track, `link` when on and
  `surface-container-highest` off, a 16px knob; focus ring as in section 10. Never Vuetify's `v-switch`, and no copy of
  its own: a recurring task's switch (`MercbotRecurringTaskRow.vue`, the same in Settings, a chat's details and a bot's
  card) and an app's tools in Connect accounts are this one. Disabled (for good, or
  while its change saves), its track is `on-surface` at 12% and its knob at 38% (section 1); it moves in 150ms, and
  flips at once with reduced motion.
- **Tooltip** (`MercbotTooltip.vue`, `.mb-tooltip`): 24px minimum height, 4px 8px padding, 8px corners, `surface` with
  `--mb-shadow-popover`, 12px/16px text, 50ms transition. Controls repeated down a long list share one: the timeline
  names every message's React, Reply and More with a single tooltip that moves to the one hovered or focused
  (`MercbotTimeline.vue`, `actionTip`), never a tooltip made with each message.
- **Filter chip** (`.mb-filter-chip`, `src/styles/mercbot.css`), Mercbot's own filters (the templates' job
  areas, Connect accounts' categories): a 32px pill (16px corners), 0 14px, 13px text, a 1px `outline-variant` border on
  nothing; chosen (`aria-pressed="true"`), `secondary-container` with `on-secondary-container` text. An app's filters are
  `AppChips.vue`'s `v-chip`s (below).
- **Hover card** (`.mb-hover-card`): up to 260px, 10px 12px padding, 12px corners, `surface-container`, popover shadow,
  12px text with a 13px/600 title.
- **Dialog:** the shared frame of `MercbotChangeTemplateDialog.css` (`.mb-ctemp`): a 55px head with the title (15px/600,
  18px on a phone) and close (first on a phone, last otherwise), a body, and a foot with the actions, the main one a `dark` pill; 16px corners. On a phone it fills the
  screen (`:fullscreen="phone"`); otherwise centred, at most 420 to 760px wide, and 900px for Settings. Dialogs built
  another way (a `v-card`, or a layout of their own) move onto this frame when they are next touched.
- **JSKIT's own screens** (sign-in and registration, password reset, email change, sign-out, two-step sign-in and its
  setup, and the "Confirm it's you" dialog, which a copy built on Mercbot shows) take Mercbot's parts through JSKIT
  shell-web's UI kit: `src/shellUi.js`, which `src/main.js` gives to `provideShellUi` before the app mounts
  (`tests/client/shellUi.vitest.js`). Each role JSKIT names maps onto a part of this guide:
  - **Button** (`MercbotUiButton.vue`): `emphasis="high"` is the `dark` pill, `medium` and `subtle` the `neutral`
    pill, `low` a `v-btn variant="text"`; `tone="danger"` is the `danger` pill (a low one is a text button in
    `error`), and `accent` and `neutral` add nothing. `size="large"` changes nothing (the pill has one height);
    `block` makes the pill as wide as its form (`.mb-set-pill--block`); `pending` is `v-pending` with a small
    spinner before the label; `icon` (`$google`, `$refresh`, `$contentCopy`, `$download`) is a leading icon from
    Mercbot's aliases (16px in a pill); `href` makes it a link. Its class, `form`, `data-testid`, aria attributes and click reach the
    button itself.
  - **Dialog** (`MercbotDialogFrame.vue`): the dialog frame above, at its narrowest (420px) and as tall as its body,
    full screen on a phone; the title heads and names it, its body and actions are made afresh at each opening (so
    the code field's autofocus takes the focus), and Escape, a click outside and its close ask the view to close it.
  - **Text roles**, on the type scale of section 2: `title` (a screen's heading) 22px/600, `heading` 18px/600,
    `subheading` 15px/600, `strong` 13px/600, `lead` 14px, `body` 13px, `caption` 12px.
  - **Still Vuetify's, drawn by the theme:** the text fields, the Sign in and Register switch, the checkbox, the card
    that holds the screen and its alerts.
- **An app's screens** (`src/components/apps`, D-167) are Material 3 inside this guide's roles, type scale and radii:
  - **Its colours** (`AppTheme.vue`): Material 3's whole light and dark scheme generated from the app's one colour, as
    the main theme's is from its seed (JSKIT material-web's tonal spot scheme; a colour with next to no hue, such as
    `#1C1C1C`, takes Material's monochrome scheme, so a black app is drawn in greys, not teal). Every role, containers
    and surfaces included, comes from it, at WCAG AA in both schemes (`tests/client/appParts.vitest.js`); the link blue
    keeps its hue. Any colour works in either mode: the scheme's tones are drawn, never the colour itself. Light or dark
    follows the person's own choice (section 11) unless the home's look fixes one.
  - **Its corners**: the look's (8px when soft) on buttons with words, fields and cards, in its dialogs too (their
    fields take it from the app's theme, `--v-app-corner`, since Vuetify starts a dialog's defaults afresh); icon
    buttons are circles at every corner choice.
  - **One keyline**: a screen's own list reaches into the screen's margin (`margin-inline: -16px`), so its items' words,
    its subheaders, the screen's headings, chips and fields start on one line, in a supporting pane too; a list without a
    leading control keeps the leading slot (24px) when another list in the same section of the same pane has one (a
    section title starts a section), so their words line up.
  - **List** (`AppList.vue`): Vuetify's `v-list` with one, two or three lines an item, 56, 72 and 88px high (title
    15px/24px; supporting text Material 3's body-medium, 14px/20px `on-surface-variant`; every line of an item wraps,
    never ending in "…", the item growing with it, its leading badge and trailing part beside the first line, and a
    trailing text wraps in its own 12em column (D-279); overline 12px), `v-list-subheader` headings in Material 3's
    title-small (14px/20px/600, `on-surface-variant`; a table's group headings the same, `.app-subheader`), a leading
    `v-checkbox-btn`, 24px icon or 40px avatar (`secondary-container`), the words 16px after it (Vuetify's spacer: 72px
    from the item's edge after an avatar or ring, 56px after an icon), and trailing 12px text, an icon button named with
    its item ("Used up: Milk"), a 40px text button (48px target, 14px label) or a `$moreVert` menu (`mb-popover`,
    `role="menu"`, 48px items); each trailing button 40px with a 48px target, 8px apart, and in a compact window a
    trailing button with an icon is a tonal button with its label, 16px in. A row stops at 840px. Supporting text was 12px here until 2026-11-30; it moved to 14/20 because Material 3's list gives it
    body-medium, and at 12px under a 15px title the item read as one line of text with a caption. A tap on the item
    opens it, ending in a `$chevronRight` when it goes to a screen and has no trailing button, menu or swipe of its own;
    in a checklist without an open it ticks. The
    checkbox and trailing controls are their own targets. A ticked item's title is struck through in
    `on-surface-variant`. A swipe's button is an icon button named by its label, with it as its tooltip
    (`MercbotTooltip`), at every width, in a list and a table alike; only a swipe without an icon shows its label as a
    text button. A swipe slides the row over a `secondary-container` layer with the action's icon at its end; past the
    threshold the row stays out while its steps run. A list's headings and rows are one keyed run: a row that changes
    group moves there, one that leaves fades as the rest close up (300ms, emphasized easing, transform and opacity; none
    with reduced motion). The Undo snackbar says what happened: the steps' notify, else the action and its item. While a press's steps run, the control pressed (checkbox, trailing button, menu, swipe button, chip,
    button or FAB) alone is `v-pending` (`aria-disabled`, a second press ignored), never disabled, so nothing fades for
    the moment the steps take and every other control stays usable; a quick-add box shows its own loading line. The
    Undo after a swipe opens over the page as every app snackbar does, 8px above the frame's `--app-snackbar-bottom`
    (a phone's navigation bar and a FAB, `useAppPanes.js`); Vuetify keeps it clear of the home bar. In a list pane
    (list-detail), the item open beside it is the list's selected (`active`) item.
  - **Section titles** (a text part of size `title`): Material 3's title-medium, 16px/24px/600; one style for them,
    and one (title-small) for subheaders.
  - **Search and quick add**: a search (an input whose icon is `search`, and a table's search) is Material 3's search
    bar: 56px, a full pill on `surface-container-high`, the search icon leading, `role="search"`, up to 720px wide. A
    quick-add box is an outlined text field with a leading add icon in the look's field shape, never a pill.
  - **Focus**: every control in an app's parts and its overlays takes section 10's ring on `:focus-visible` (buttons,
    chips, links, a checkbox's 40px target), and a list's row the inset one (`AppTheme.vue`).
  - **Filter chips** (`AppChips.vue`): `v-chip`, outlined when off, filled `secondary-container` with `$check` when on,
    with `aria-pressed`; 32px (taller, a line at a time, for a long label, D-279) with 48px targets, rows of them 16px apart (8px across), so the targets meet and never
    overlap. The suggested questions in an app's chat are 32px chips spaced the same way.
  - **FAB**: `v-fab extended` in `primary-container`, 16px from the bottom right of the window, above a phone's bottom
    bar (80px) and clear of the open chat, in the frame's layer outside the app's area (section 7); at most one a
    screen; the screen's end scrolls clear of it.
  - **The app's bar**: one Material 3 small top app bar (section 7). Its leading control is the shell's
    (`ShellUpButton`): on the app's main screens the app's close (an X named for where it goes), on Settings, its
    screens and below them the shell's Up (`$arrowBack`); after it the app's logo or tile and name on the main screens
    (the name alone on a phone), the screen's title elsewhere (`AppBarHeading.vue`, 22px/28px/400, one line, ellipsis,
    and the page's one `h1` on every screen); the app's actions stay at the end, and on a phone the More menu is a
    `role="menu"` of 48px `menuitem` rows, the bar's one overflow menu. In a compact window a screen's bar actions are
    its first as an icon, then the Ask pill and the ⋮ menu holding the rest, the destructive one last in `error`, then
    the platform's entries; a divider only between two groups that both have entries. The app's chat panel heads with one 64px line: the bot, its name (15px/600)
    and a one-line subtitle (12px) that ends in "…". The bar is the shown screen's: during a move it stays the one before's until the
    next screen shows.
  - **Dialogs** (`AppDialog.vue`): a dialog holding a long form (more than two fields, a file or picture field, or line
    items) fills a compact window's screen, square, with a sticky 56px
    bar: `$close` named "Close", the title (18px/600) and the form's main button as a `primary` text button. A short
    form's dialog in a compact window is the basic dialog below, 16px from the window's top and never taller than what
    the keyboard leaves of it, its content scrolling between its title and its actions. Wider, it is Material 3's basic
    dialog in this guide's frame (D-170): at most 560px, 16px corners, 24px in, its title
    headline-small on the type scale (22px/28px at 400) 16px over the content, and, holding a form, Cancel then the
    form's main action as text buttons at its foot on the right, 24px under the content and 8px apart (the main one
    `primary`); the form's other buttons (a Remove that asks first) stay in the form. Every app dialog opens over the page, centred on the window, never inside
    the app's area, whose CSS fence would hold it there (D-168). A form in a dialog, full screen or not, puts its fields straight on the
    dialog's surface: no card of its own (`AppForm.vue`, a `text` card without padding). A field's helper text (`hint`)
    sits under it, always shown until a problem takes its line, and its unit (`suffix`) after its value; fields stand
    8px apart, and 8px more under a hinted one, so a hint never touches the next field's floating label; a switch's hint
    starts under its label. A switch is Material 3's (`AppTheme.vue`): off, a `surface-container-highest` track with a
    2px `outline` border and a 16px `outline` handle (3:1 on every surface); on, a `primary` track and an `on-primary`
    handle; its colour changes in 200ms.
  - **A life indicator** (`AppLife.vue`, D-171): an item's leading 40px ring, 4px, its arc the share of life left from
    twelve o'clock clockwise with round ends and a 4px gap to its track; its colour by its days left (one fact, so equal
    words are equal colours): green 4 days or more, amber 2 or 3, `error` on its last day and the day before (an arc of at
    least 10%), and after its last day a full 38px `error` disc with an `on-error` "!", the heaviest mark on screen (3:1
    on every surface); without a clock `outline-variant` alone. Its colours come from the app's scheme (`appLife.js`);
    its words start the item's second line at 600 in the indicator's colour (AA on every surface), on one line ending in
    an ellipsis, its ring lighter in light (3:1), its track quieter in dark (tone 17). The arc and track move in 500ms on
    Material 3's emphasized easing and their colours in 200ms, not with reduced motion.
  - **A long list** ends with "N of M" (12px, `on-surface-variant`, tabular figures, a polite live region) and a Show
    more text button (`$expand`) on one 48px line, adding the next page at the end.
  - **Empty state** (`AppEmpty.vue`): a 40px icon on a 72px `primary-container` disc (`$inbox`; `$lock`, `$warning`, `$searchOff` for why) over one 13px
    line in `on-surface-variant`, centred, for lists and tables, in the part's own `empty` words.
- **Lists, chips, fields, tabs, menus:** Vuetify's `v-list-item`, `v-chip` (8px corners), `v-text-field` /
  `SelectField` (outlined, `comfortable` density where set, 8px corners), `v-tabs` (in Mercbot's own screens
  `density="compact"` with the `mb-tabs` class, 13px labels as wide as their words: chat details, a bot's card, the
  Vault), `v-menu` with the `mb-popover`
  content class (lint refuses a `v-menu` without it: `vue/no-restricted-syntax` in `eslint.config.mjs`); a popup of
  actions or choices is a `MercbotMenu`, which sets it (section 10, Menus). Every form
  field is one of these, corners 8px (`src/theme/index.js` `withFieldCorners`): lint refuses a plain `<input>`,
  `<textarea>` or `<select>` in a component, but for the chat's composer and file pickers, each excused where it stands
  with its reason.
- **Icons:** `$`-named aliases (Material Symbols through JSKIT, plus `src/theme/icons.js`); 16 to 18px in buttons and
  rows, 11px for the Public or Private mark beside a name.
- **Avatars:** bots are drawn faces in their colour (`MercbotAvatar.vue`), people are initials on
  `surface-container-highest`, a chat with several members a composite of them (`MercbotChatAvatar.vue`).
  A mark too small for a bot's face (the "seen" mark, a bot mentioned in a reply) and the bot and reaction icons are
  the tiny cloud with big manga eyes (`MercbotTinyCloud.vue`, `$smartToy`, `$mood`, `$addReaction`; D-229), never a
  round face with two dot eyes.
- **Pinned chats** are left out of this guide until the change to the home's everyone chat lands; then they are
  row-height chips.

#### App area (UI pass)

Settled in the deep UI pass (2026-12-03) for `src/components/apps`; where a line above says otherwise for these parts,
this holds.

- **Buttons inside an app's area are Material 3's.** An app's own parts, in its theme, keep Material 3's buttons in the
  look's corners: a part's `emphasis: primary` button and a board card's Move a `flat` `primary` button, a tonal one
  where Material 3 has it (Choose a file in an app's form), text buttons for the rest. "No `flat` or `tonal` `v-btn`"
  holds around the apps (BotApp Center, My data, App details and their dialogs), where a filled button is the pill.
- **The platform's own words over an app are Mercbot's:** the draft's banner, a copy's update and Switch on AI are
  `v-alert`s (`tonal`, `compact`) whose main action is the `dark` pill (`AppFrame.vue`, `AppCopyUpdate.vue`,
  `AppNeedsAi.vue`).
- **A screen that couldn't open** says so in place (section 9): a `v-alert`, `error` with Try again for a failed read,
  `info` for an app, screen or view that isn't there, at most 720px wide, with Open the draft as the `dark` pill when a
  draft is all there is (`AppFrame.vue`, `AppViewPart.vue`).
- **Focal value** (`AppFocus.vue`): a screen's one headline figure, the only size off section 2's scale: Material 3's
  display-small, 36px/44px at 400, its label 14px/20px at 600, 20px in, 16px corners, at most 360px wide, on
  `primary-container`, `surface-container-high`, or `error-container` with a 32px alert icon before the figure.
- **Empty state** (`AppEmpty.vue`): Material 3's, its icon at 40px in `on-primary-container` centred on a 72px
  `primary-container` disc, over its one 13px `on-surface-variant` line, 8px apart, 24px 16px around, centred; a Clear
  filters text button under it when filters emptied it. Around the apps an empty list is section 9's one line.
- **The app's chat loads as a chat** (`AppBotChat.vue`): three `list-item-avatar-two-line` skeletons and the
  composer's empty pill, never a spinner.
- **Tiles** (`AppTile.vue`): an app's colour with its picture white on it; a black (Ink) tile is drawn as a black bot is
  (section 11, `resolveBotColor`): `inverse-surface` with its picture in `inverse-on-surface`. BotApp Center's tiles sit
  in columns of at least 220px, 16px apart, and two to a row, 12px apart, on a phone.
- **Which navigation:** section 7's compact window is Material 3's, under 600px
  (`useShellWindowSizeClass` `isCompact`, D-168 amended): the bottom bar there, the rail from 600px. In the rail a
  label takes a second line, hyphenated, before an ellipsis (labels may be 12 characters); the bar's stays one line.
- **List-detail:** a page shows its list beside it however it was reached: its `parent`, else the screen Up returns to,
  else the app's first screen (`listPaneOf`). One FAB a window: beside a detail with a FAB of its own the list pane's
  isn't drawn (`listPaneParts`).
- **A form's basic dialog** keeps its title and actions in sight at every width, its content scrolling between them,
  within the window less 24px above and below (`AppDialog.vue`).
- **Focal value tones:** `primary`, `warning` (`warning-container`, the clock before the figure, as a warning chip has
  it), `danger` and `neutral`.
- **Calendar and timeline in a compact window:** a calendar's month is the month's days that hold something, and today,
  each with its cards (a grid of weeks from 600px); a week is its week at every width. A timeline is one week, its days
  filling the width (four weeks, scrolling sideways if they must, from 600px).
- **A table in a compact window** keeps each cell on one line, scrolls sideways in its own box, and pins its row
  actions at its end on `surface`.
- **Charts** sit in their own box (`min-width: 0`, clipped), a skeleton in their place while their code loads; a pie of
  one slice has no border.

#### App parts to Material 3 (2026-12-21)

The Builder writes app screens from these parts only, so each is drawn to Material 3 by the platform. Where a line
above says otherwise for these parts, this holds:

- **Dialogs** (`AppDialog.vue`): a form anywhere in a dialog gives it Cancel and the form's main action. A dialog
  without one, or whose form has no buttons, ends at its foot on the right with a plain text Cancel when a button of its
  own closes it or goes to a screen (it asks a question that button answers), else a `primary` text Done. A
  button's `confirm` asks in Material 3's basic dialog (`AppConfirm.vue`): never full screen, no Close, its question as
  the headline, then Cancel and the button's label as text buttons, the confirm one in `error` when the steps put a
  record away; the menu or bar it came from keeps the keyboard's place. The save check refuses a button in a dialog
  that only closes it, the names Cancel, Close, Done and Back on one that does more, and any primary button there but
  its form's.
- **Buttons:** `emphasis` primary is filled, secondary is tonal in `secondary-container` with `on-secondary-container`,
  subtle (or none) is text; every button keeps the
  default density, so it is 40px with its 48px target whatever the look's density. A button never stretches across
  its column, and a card's buttons are full size.
- **On/off** is Material 3's inset switch in `primary` at a list row's end, compact so a one-line row stays 56px with
  its 48px target, named by its label and the row ("Email: Reminders"), which saves at once with Undo (`AppList.vue`).
  In a form, a yes/no field is a checkbox (it is saved later with the form), never marked required, and a choice
  required outright (not by a formula) with 2 to 4 choices is a radio group.
- **Setting one value** is an outlined field that shows the stored value and saves it on Enter or on leaving it
  after the person typed, one save at a time (`AppSaveInput.vue`), its refusal under it; an emptied number or money
  box goes back to the stored value.
- **Choosing one of 2 to 5** on a screen is an outlined segmented button, 40px, the chosen one on `secondary-container`
  with a check, a group named by its label whose options each say whether they are pressed (`AppSegmented.vue`).
- **Form headings** are title-small subheaders (14px/20px, `on-surface-variant`), left out when none of their fields
  shows, and a form with a required field (never a yes/no) starts with "* indicates required".
- **Text:** `small` is body-small, 12px/16px in `on-surface-variant`; a section title is an `h2`, its icon plain beside
  it at 24px in `primary`.
- **Chips** are 32px. **Cards** are Material 3's outlined card: `surface`, a 1px `outline-variant` edge, 12px corners.
  **Progress bars** are 4px with round ends. A **table's** number, money and date columns are right-aligned in tabular
  figures. **Tabs** fill a compact window when there are four or fewer.
- **Lists:** a row with empty supporting words is one line high. A list without a leading part keeps a 40px slot beside
  avatars or life rings and 24px beside icons or checkboxes, lining up only with the lists in its own dialog, pane or tab.
  A records piece's filter chips show their counts ("Done · 3", "None · 2"). Totals and charts with nothing to show have the
  empty state.

## 7. Shell and navigation

- **Names:** one name for each thing, the same in every screen, message and help page (room, private chat, recurring
  tasks, ready-made app, templates, Connect accounts, Home files, File storage, Spending and the rest); the list is in
  `help/WRITING.md`, and `tests/server/retiredScreenNames.test.js` keeps the retired names out of the screens.

- **Columns** (`src/components/mercbot/shellGeometry.js`): the sidebar 240 to 400px, resizable, folding to an 88px rail
  under 704px or when compact (each face's name under it, 12px/16px on one line with an ellipsis, as Material 3's rail
  labels a destination; BotApp Center, the pinned apps and Home files scroll with the faces under the home switcher,
  up and down only, with no scrollbar taking a face's width); the chat at least 424px, its content at most 960px wide; the details panel 280 to 336px,
  docked when there is room, otherwise sliding over the chat.
- **Sidebar** (`MercbotSidebar.vue`, `MercbotChatList.vue`): the home switcher with Search at the top, then the
  **BotApp Center** and **Home files** rows; then **Rooms**, **Apps** (the home's pinned and other apps), **People**
  and **Bots**, each a 12px `on-surface-variant` title with a **+**, folding when its title is clicked. A section with
  nothing in it says so in its one empty line (section 9): "No apps yet", "Nobody else here yet", never a bare
  heading. The foot is the account button and one **Connect accounts** pill (its window holds the outside accounts and
  Your accounts and skills); Skills has no button of its own (the search palette, its shortcut and the composer's "/").
- **Phone, under 600px** (`PHONE_BELOW`): the chat fills the screen and the sidebar is a drawer from the left over a
  scrim (`scrim` at 18%), opened by the header's menu button and closed by a tap outside, a swipe toward the edge or
  choosing a chat (`MercbotDrawer.vue`, `drawerSwipe.js`).
- **Breakpoints:** one phone breakpoint, written `@media (max-width: 599px)` everywhere in CSS. Any other width comes
  only from `shellGeometry.js`'s named sizes, never a number of its own.
- **Pages outside the shell** (the help centre, Mercbot's templates and a template's pages, the sign-in pages, the
  Front page below) lay out columns of their own, so they may name widths of their own in their CSS: the help centre's
  page list (250px) and outline (210px) beside the page, the outline folding away under 1100px. The phone's 599px holds
  for them too.

### An app's navigation (D-168)

The reference for an app's frame (`src/components/apps`): Material 3's, drawn by the platform for every app, chosen by
the window and never by the app (a definition's `navigation.style` changes nothing). Sizes in px, measured in Preview;
colours are theme roles (section 1), weights this guide's (section 2: Material 3's medium label is 400 here, the
current destination's 600).

- **Which, where.** The window is the one the person sees: an app framed in the home's page (D-202) follows the home's
  window, not its frame's, so it has the rail wherever the home isn't a phone's and never stacks its bottom bar over
  the home's bar of open apps (`useNavigationCompact.js`, D-168 amended 2026-12-07). In a compact window (under 600px) a navigation bar at the bottom, on the main screens only (the
  app's first and its everyday navigation's), with two to five destinations; wider a navigation rail on the left on
  every screen, with two destinations or Settings. Fewer: none. Settings and every screen below the main ones show the
  bar's Up and no bottom bar (`AppNavigation.vue`, `appNavigation.js`).
- **A destination** (`AppNavDestination.vue`), in the bar and the rail alike: a link, `aria-current="page"` when
  current; its 24px icon centred in a 32px-high active indicator pill (16px corners), 64px wide in the bar and 56px in
  the rail; its label 4px under the pill, 12px/16px, one line with ellipsis. Inactive: icon and label
  `on-surface-variant`, label 400. Current: the pill `secondary-container`, the icon `on-secondary-container` (filled
  where it has a filled form: `$personFilled`, `$settingsFilled`), the label `on-surface` at 600. The pill grows in from
  its centre (`scaleX`) in 200ms on `cubic-bezier(0.2, 0, 0, 1)`, still with reduced motion; it carries the state layer
  in its content's colour (hover 8%, focus and press 10%) and the focus ring (section 10).
- **Navigation bar:** 80px high (plus the home bar's `env(safe-area-inset-bottom)`), fixed across the window's foot on
  `surface-container`, 12px top and 16px bottom padding, 8px between destinations, each an equal share; the screen's
  end and a FAB sit above it, never under it.
- **Navigation rail:** 80px wide on `surface`, no border, sticky from under the top app bar to the window's foot;
  destinations from 12px down, 56px each and 12px apart, Settings (`$settings`) pinned to its foot, 16px up.
- **Top app bar:** Material 3's small one, at least 64px, on `surface`, sticky at the top of the window and
  `surface-container` once the page scrolls under it (200ms); its leading control 16px in (4px on a phone), its title
  title-large, 22px/28px at 400; icon actions Vuetify's default 40px buttons (48px targets).
- **Settings page** (`AppSettingsPage.vue`, `/apps/<slug>/settings`): one-line list items 56px high, each its leading
  icon (`on-surface-variant`), its label (15px) and a trailing `$chevronRight`; one group, so no section title. The list
  reaches 16px into the screen's margin, so its icons start on the keyline, and stops at 720px. The
  phone's More menu has one Settings entry for it; the rail's last destination is it.
- **Outside the app's area.** The bar, the rail, dialogs and a screen's FAB sit outside the app's area (its CSS fence,
  `contain: paint`, would hold anything fixed to the area), so an app's CSS styles its screens only.

## 8. Motion

- **Short and plain:** 150 to 200ms for state changes [10 of 20 transitions]; tooltips 50ms; the phone drawer slides
  in and out in 200ms `cubic-bezier(0.4, 0, 0.2, 1)` (`MercbotDrawer.vue`), as Vuetify's drawers do.
- **Only `transform` and `opacity` animate** for anything that moves on screen (the drawer, previews, toasts).
- **A thinking bot is lively** (D-228): its face's tricks (0.6 to 1s each, a rest of 1.2 to 2.8s between) and the
  status line's rolling words (300ms every 2.4s) are the one place motion runs longer, transforms and opacity only.
- **Reduced motion is honoured:** each animation has a `@media (prefers-reduced-motion: reduce)` rule that removes it
  (8 places, e.g. `MercbotChatPanel.css`, `MercbotTimelineCards.css`, `MercbotAvatar.vue`, `MercbotDrawer.vue`).

## 9. States and feedback

- **Loading:** a `v-skeleton-loader` in the shape of what is coming [24: text, list-item-two-line, table, card,
  heading]; a control's own loading line where it has one; a spinner only where nothing has a shape yet (2, e.g. the
  sign-out card).
- **Empty:** one short line in `on-surface-variant`, 12 to 13px, saying what would be there, with the action that adds
  it beside or under it (`MercbotChatList.css` `.mb-empty-hint`, each section's "+ ..." row).
- **Errors where they happened:** a load that failed shows a `v-alert` in place, `variant="tonal"`,
  `density="compact"`, `type="error"` / `warning` / `info` [16]; a failed action is reported through JSKIT's
  action feedback (`errorRuntime.report(... intent: "action-feedback")` in `MercbotShell.vue`), which shows a snackbar
  that doesn't move the page.
- **Refusals** show the server's own sentence (`accountApi.js` `refusedWork`, `MercbotShell.vue` `reportFailure`).

## 10. Focus and keyboard

- **Focus ring:** `outline: 2px solid` `secondary` with `outline-offset: 2px` on `:focus-visible`, always; `-2px` only
  inside a tight list where a 2px offset would be clipped. No other colour.
- Every icon-only control has a name (`MercbotIconButton.vue`'s `label`), shown as its tooltip too.
- **Menus (D-302):** a popup of actions (Export, a row's ⋮, the composer's +) or of choices (Sort, a category) is a
  menu, as WAI-ARIA's menu button pattern has it, through one component, `MercbotMenu.vue`, never a plain `v-menu` of list rows
  (`tests/client/menuRoles.vitest.js` refuses one). Its opener binds the activator slot's `props`: Vuetify's
  `aria-haspopup="menu"` and `aria-expanded`, and the id the menu is named by (a menu opened at a `target` has a
  `label`). Its `v-list` binds the default slot's `menu`: `role="menu"` and the keys. Each row is a `menuitem`; one of a
  choice a `menuitemradio`, and a setting a `menuitemcheckbox`, each with `aria-checked`; a row that can't be chosen has
  `aria-disabled="true"` and `tabindex="-1"`, so the keys still reach it. Enter or Space on the opener opens the menu on
  its first item, Down and Up open it on the first and last; in it Down and Up move through every row, wrapping, Home and
  End go to the first and last, Enter and Space pick, Escape closes it back on the opener and Tab closes it and moves on
  as from the opener. A popup of something else (a form, a field's options, reactions) is not a menu. Checked in a
  browser by `tests/e2e/menu-keyboard.spec.ts`.

## 11. Dark mode

- Light, dark or system, system by default, in Settings → General → Appearance (`useShellTheme.js`); the same roles in both
  schemes. Content colours don't change; a black bot draws near-white (`accent.js` `resolveBotColor`). An app follows
  the same choice (its look's "system", the default), unless the home's look fixes light or dark.

## 12. Phone widths

- Under 600px: full-screen dialogs, the drawer (section 7), and the composer and header chip as on a computer.
- The app keeps clear of a notch and home bar with `env(safe-area-inset-*)` (`src/styles/mercbot.css` `.mb-shell`);
  on a touch screen at least 16px text in fields, so iPhone Safari doesn't zoom; no double-tap zoom
  (`touch-action: manipulation`); text never touches the screen's edge.

## Front page

The site's own pages for people who haven't signed in yet (a front page, an about page, a phone page and the welcome
before signing in) are a page design of their own, and may differ from the app in two ways only:

- **Display sizes:** headlines and a wordmark from 24 to 70px, beside the scale of section 2 for everything else.
- **Two page breakpoints:** `@media (max-width: 899px)` for a narrow window and the phone's `(max-width: 599px)`.

The invitation to install Mercbot on a phone (`MercbotInstallSection.vue`, D-157), at the top of the home page and of
the shell, is drawn as such a page's section wherever it shows: its one action is the pill at 48px high, half that
round, 15px/600, across the section (at most 420px).

The first-run intro (`MercbotIntro.vue`), the slides before a person's first home opens, is such a page too: its titles
are display sizes (30px, 24px on a phone), its pictures shrink to fit under 600px, and its buttons are the 48px pill,
24px corners, 15px/600, 288px wide: Next (Get started on the last slide) the `dark` one and Previous the `neutral`.

Everything else holds as in the app: roles only, 400 and 600 weights, the two shadows, the radii of section 4, the
pill for filled buttons and the `secondary` focus ring.

## UI pass method

A UI pass checks screens against this guide, never against Material 3, and changes only how they look and behave
visually, never what they do.

1. **Resolve the scope.** The whole app: every screen and dialog reachable from the shell (the sidebar, a chat, chat
   details, Settings and each of its sections, Files, Apps, Library, the account menu, the help centre and sign-in). A
   section: every screen in it. A change: the screens the changed files draw.
2. **List each screen's parts** against sections 1 to 12: colours (roles, accent, content colours), type, spacing,
   shape, depth, components, states, focus, dark mode, phone.
3. **Read the source** of each part: no hex colours; borders, shadows, radii, sizes and weights from the values above;
   components from section 6 rather than a new look-alike.
4. **Look at it.** In Preview, at 1280px and 390px, light and dark, signed in: screenshot each screen and each state
   (loading, empty, error, full), Tab through it once to see the focus ring, and compare with the rules. A computed
   style read (`getComputedStyle`) settles a size or colour; read theme roles on `.mb-shell`, where the accent applies.
5. **Fix each difference** in the component that owns it, so every screen using it follows.
6. **Check:** `npx jskit check` (its navigation rules are required; its Material 3 rules still run), `npm run lint`,
   the client tests of the changed components, and screenshots after the fix at the same widths and schemes.
7. **Report** each screen checked, what differed, what changed with its file, and the screenshots taken.
