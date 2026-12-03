# Self-service account settings

This boundary gives a signed-in person control over their own profile and
personal preferences.

## Sources

- Main: `src/pages/account/index.vue`
- `src/pages/account/[section].vue`
- `src/placement.js`
- `packages/main/src/client/providers/MainClientProvider.js`
- `src/components/account/settings/AccountSettingsProfileSection.vue`
- `src/components/account/settings/AccountSettingsPreferencesSection.vue`

## Public contract

Account details keeps what only it has: Profile, and the preferences Settings doesn't have (language, time zone,
date and number formats, currency, avatar size). The bots' rules (Settings → Permissions), the month's spending
(Settings → Spending) and the theme and accent colour (Settings → General → Appearance) are the Settings dialog's
alone, never here twice (UX pass, SR-Q1, D-237); the Preferences form keeps the theme it read, so saving it never
changes the theme. What belongs to the home rather than the person, such as its main bot and Builder and the bots'
common knowledge, is in the shell's Settings dialog (`genesis/program/application/shell-navigation.md`, D-119), not here.

The page sits under JSKIT's top app bar, titled Account settings, with the Up
arrow back the way the person came (or to Mercbot's start, which opens their
home) and the settings' Done action in the bar where Up can't go back (D-64).
Each section is a page of its own, `/account/<section>` (Profile, Preferences),
whose parent is the section list at `/account`: on a phone or a
medium window the list leads to one section and Up returns to the list; a wide
window shows the list beside the open section, or beside the first section on
the list's own page.

Signed-in people can view and update their display name, avatar, locale and
format preferences; the avatar reads "<name>'s avatar" (or "Your avatar") to a screen reader. Avatars are kept with Mercbot's own files (the files bucket, D-91), where every server finds
them (`files/files.md`, D-19). Mercbot sends no notification emails, so there are no
notification choices. The account email is visible but
cannot be edited as profile data. Loading preserves the settings layout,
validation remains beside the relevant field, and command failures use shared
feedback without shifting the form.
