// Removing an app and bringing it back (D-149) on the page: what the confirmation says, the Removed list in Apps (retired
// views, D-62, and removed apps together) and what bringing one back says.

/**
 * The confirmation before an app is removed: what goes, that its records stay, and where it comes back from.
 * @param {{ name: string }} app
 */
export const removeQuestion = (app) => ({
  title: `Remove ${app.name}?`,
  text: "It leaves Apps and the sidebar, its jobs stop, its public page goes offline and its chats are put away. " +
    "Its records stay where they are, and you can bring it back as it was from Removed, in Apps."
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
