// The BotApps repository (appCatalogue.js, D-221) for route tests that never read it: nothing is read, the version of
// each app here is the one to offer (`known`), and there is none to check (`checks`, D-248).
export const QUIET_CATALOGUE = Object.freeze({ freshen: async () => {}, freshenGallery: async () => {}, known: () => true, checks: () => false, check: async () => {} });
