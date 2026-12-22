// Removing an app and bringing it back (D-149) on the page: what the confirmation says, the Removed list in Apps (retired
// views, D-62, and removed apps together) and what bringing one back says.

/**
 * The confirmation before an app is removed: what goes, that its records stay, and where it comes back from (BotApp
 * Center, as the sidebar names it, D-207), with its button saying what it does.
 * @param {{ name: string }} app
 */
export const removeQuestion = (app) => ({
  title: `Remove ${app.name}?`,
  text: "It leaves BotApp Center and the sidebar, its jobs stop, its public page goes offline and its chats are put away. " +
    "Its records stay where they are, and you can bring it back as it was from Removed, in BotApp Center.",
  confirmLabel: "Remove app"
});

/**
 * The Removed list's tiles, the last removed or retired first: each removed app and retired view, as GET …/apps/retired
 * answers them, with what it is.
 * @param {{ views?: object[], apps?: object[] }} removed
 */
export function removedTiles({ views = [], apps = [] }) {
  const tiles = [
    ...apps.map((app) => ({ key: app.app, kind: "app", title: app.title, icon: app.icon, color: app.color, picture: app.picture ?? null, label: "Removed", at: app.removedAt })),
    ...views.map((view) => ({ key: view.view, kind: "view", title: view.title, icon: view.icon, color: view.color, picture: view.picture ?? null, label: "Retired view", at: view.retiredAt }))
  ];
  return tiles.sort((one, other) => String(other.at).localeCompare(String(one.at))).map(({ at: _at, ...tile }) => tile);
}

/** Whether this person brings a tile back: anyone a view (D-66), only owners and admins an app. */
export const canBringBack = (tile, canManage) => tile.kind === "view" || Boolean(canManage);

/** What bringing one back says: that it's back, and under which name when another app or view had taken its own. */
export const broughtBackText = (back, title) =>
  (back.renamed ? `${title} is back, as ${back.title}, because another app or view has its name.` : `${back.title} is back.`);

// Removing a field (FieldRemoval.vue): what changes in each app, by screen, in plain words. The server's change kinds
// (shared/removal.js) are the Builder's ("part", "form field"); a person reads what they see.
const CHANGE_WORDS = {
  part: ["something it shows", "things it shows"],
  column: ["a column", "columns"],
  "form field": ["a box in a form", "boxes in forms"],
  sort: ["a list's order", "lists' order"],
  filter: ["a list's filter", "lists' filters"],
  totals: ["totals grouped by it", "totals grouped by it"],
  total: ["a total", "totals"],
  headings: ["a list's headings", "lists' headings"],
  tick: ["a list's tick", "lists' ticks"],
  switch: ["a row's switch", "rows' switches"],
  swipe: ["a row's swipe", "rows' swipes"],
  "quick add": ["a quick-add box", "quick-add boxes"],
  send: ["a message a form sends", "messages forms send"]
};
const listed = (items) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const screenName = (use, key) => use.screens?.[key] || key;

/**
 * One app's line: its name (a draft's marked), then each screen it changes on, by name, with what changes there.
 * @param {{ app: string, version: string, screens?: Record<string, string>, changes: { screen: string, kind: string }[] }} use
 */
export function fieldUseLine(use) {
  const byScreen = new Map();
  for (const change of use.changes) {
    const kinds = byScreen.get(change.screen) ?? new Map();
    kinds.set(change.kind, (kinds.get(change.kind) ?? 0) + 1);
    byScreen.set(change.screen, kinds);
  }
  const screens = [...byScreen].map(([key, kinds]) => `on ${screenName(use, key)}, ${listed([...kinds].map(([kind, count]) => {
    const [one, many] = CHANGE_WORDS[kind] ?? [kind, kind];
    return count === 1 ? one : `${count} ${many}`;
  }))}`);
  return `${use.app}${use.version === "draft" ? " (draft)" : ""}: ${screens.join("; ")}`;
}

/** The lists that will show more once the field's condition goes, one line a screen, by the screen's name. */
export function widenedLines(use, fieldLabel) {
  return [...new Set(use.widened.map((entry) => entry.screen))].map((key) =>
    `${use.app} › ${screenName(use, key)}: a list there filters on ${fieldLabel}. Without that condition, it will show more records.`);
}
