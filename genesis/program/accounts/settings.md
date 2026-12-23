# Your account (self-service account settings)

This boundary gives a signed-in person control over what is theirs rather than a home's: their profile, their homes,
their personal preferences and their notifications.

## Sources

- Main: `src/pages/account/index.vue`
- `src/components/account/MercbotAccountPage.vue`
- `src/components/account/accountTheme.js`
- `src/theme/index.js`
- `src/pages/account/[section].vue`
- `src/components/mercbot/MercbotAccountMenu.vue`
- `src/placement.js`
- `packages/main/src/client/providers/MainClientProvider.js`
- `src/components/account/settings/AccountSettingsProfileSection.vue`
- `src/components/account/settings/AccountSettingsPreferencesSection.vue`
- `src/components/account/MercbotAccountHomes.vue`
- `src/components/account/MercbotAccountSection.vue`
- `src/components/mercbot/MercbotSettingsNotifications.vue`
- `src/placementExtensions.js`

## Public contract

Your account keeps what is the person's own, the same in every home: Profile; Your homes; the preferences Settings
doesn't have (language, time zone, date and number formats, currency, avatar size); and Notifications (D-133), which
was a section of the home's Settings dialog until it moved here. The bots' rules (Settings → Permissions), the month's spending
(Settings → Spending) and the theme and accent colour (Settings → General → Appearance) are the Settings dialog's
alone, never here twice (UX pass, SR-Q1, D-237); the Preferences form keeps the theme it read, so saving it never
changes the theme. What belongs to the home rather than the person, such as its main bot and Builder and the bots'
common knowledge, is in the shell's Settings dialog (`genesis/program/application/shell-navigation.md`, D-119), not here.

Your account is opened from the account menu's Your account, above Settings, on the web and in the phone apps alike,
from Settings → General → Your account, and from the search palette's Your account (found by "notifications" too). It is drawn in Mercbot's own frame (`MercbotAccountPage.vue`, as the
Home files page is): one bar, titled Your account, holding the page's way out and its actions, over JSKIT's account
settings (`AccountSettingsClientElement`). Each section is a page of its own, `/account/<section>`, whose parent is the
section list at `/account`: on a phone or a medium window the list leads to one section, titled by the section, and
Up returns to the list; a wide window shows the list beside the open section, or beside the first section on the
list's own page. The list's own parent is Mercbot's start, which opens the home the person used last, or their first
(D-36): Up on the list goes back the way the person came, else there. On a wide window the list and the open section
are one screen, whose rows switch the section in place, and the bar's Up is that screen's close (X), which leaves it
the same way (JSKIT's account settings; a Done shows only when the way back is another site). It wears the home's look however the person
came, a fresh load included (`accountTheme.js`): the home's colours, which JSKIT applies only inside a home
(`config/public.js` `workspaceSettings`: its primary, near-black in light and near-white in dark, white surfaces, a grey
surface-variant and secondary, and a person's initials, with no picture, in the neutral colour the home draws them
in), its dialogs and menus too. JSKIT's account settings take their parts' look from
Mercbot's Vuetify defaults (`src/theme/index.js` `withAccountLook`): compact rows with plain icons and the 8px corners
of the home's own rows, the open section marked by its `secondary-container` row as a home marks the open chat, and
each section's form flat on the page under its icon and title. Profile and Preferences draw no card of their own:
Profile shows the avatar beside its buttons, and Preferences two fields to a row from a small window up.

The sections are `settings.sections` placements (`src/placement.js`: Profile, Your homes, Preferences, Notifications,
in that order), so another part adds one by placing it, in its `order`, and it shows in the list and as its own page
like Mercbot's own. Your homes and Notifications are drawn as Settings' sections are (its rows and cards), inside
`MercbotAccountSection.vue`, which says their `notify` and `failure` in the app's snackbar as the shell says Settings'.
A copy built on Mercbot adds such a section by placing it and naming its component in `src/placementExtensions.js`
`accountSections` (`componentToken` → `() => import(...)`), which `packages/main`'s client provider registers the same
way; every section loads with the page that shows it, never on every page's first load.

Your homes lists every home the person is in, from the home switcher's one read of JSKIT's workspaces (`homesApi.js`,
`GET /api/workspaces`, never a read per home): each home's tile, name and the person's role in it (Owner, Admin,
Member; an owner's says "You own this home"), with Open, to the home's page. Make a new home opens the home switcher's
New home (`MercbotNewHomeDialog.vue`), which goes to the home it made. Someone in no home reads "You're not in any home
yet" beside Make a new home; homes that didn't load say so in the card, with Try again.

Preferences holds the person's country beside their currency (`countryStep.js`, `genesis/program/account/country.md`):
read once for the page (its own "Your country didn't load." in place), every country named in their language, and saved
first when changed, before the rest (a refusal said at the field, "Your country wasn't saved. Try again.", and nothing
else saved). Its currency offers every currency the browser knows, the country's own first, in place of JSKIT's five.

Signed-in people can view and update their display name, avatar, locale and
format preferences; the avatar reads "<name>'s avatar" (or "Your avatar") to a screen reader. Avatars are kept with Mercbot's own files (the files bucket, D-91), where every server finds
them (`files/files.md`, D-19). Mercbot sends no notification emails, so there are no
email choices. The account email is visible but
cannot be edited as profile data. Loading preserves the settings layout,
validation remains beside the relevant field, and command failures use shared
feedback without shifting the form.

## Proved by

- `tests/client/accountPage.vitest.js` (the sections as their own pages, the list beside the open one or alone on a
  phone, and the page's look)
- `tests/client/accountSections.vitest.js` (a section placed among them, drawn and saying what it did in the snackbar)
- `tests/client/accountHomes.vitest.js` (Your homes from one read, Open, Make a new home, none yet, and a read that
  failed)
- `tests/client/accountCountry.vitest.js` (the country saved first, and nothing else saved when it is refused)
- `tests/client/accountPreferencesSection.vitest.js`, `tests/client/accountProfileSection.vitest.js` (Preferences and
  Profile flat on the page; the avatar's accessible name)
- `tests/client/accountLook.vitest.js`, `tests/client/accountSettingsForms.vitest.js`
