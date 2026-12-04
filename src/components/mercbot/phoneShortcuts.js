// The phone app's shortcuts (a long press on its icon): the home open now, its Files and its Apps, kept to the home the
// person is in. Inside a phone app JSKIT's mobile capability gives them (configurePhoneShortcuts, from the main client
// provider); on the web there are none and these do nothing.

// readable-check: allow module-state - shared resource: the page's one set of app shortcuts, which the shell keeps up to date
let appShortcuts = null;

/** Takes the app's shortcuts (JSKIT's mobile.appShortcuts), inside a phone app only. */
export function configurePhoneShortcuts(shortcuts) {
  appShortcuts = shortcuts?.available ? shortcuts : null;
}

/** The shortcuts for the home at `slug`: the home, its Files and its Apps. */
export function homeShortcuts(slug) {
  const home = `/w/${encodeURIComponent(slug)}`;
  return [
    { id: "home", title: "Home", description: "Your home's chats", path: home },
    { id: "files", title: "Files", description: "Your home's files", path: `${home}/files` },
    { id: "apps", title: "Apps", description: "Your home's apps", path: `${home}/apps` }
  ];
}

/** Shows the shortcuts of the home at `slug`, or none when the person is in no home. */
export async function showHomeShortcuts(slug) {
  if (!appShortcuts) return;
  await appShortcuts.set(slug ? homeShortcuts(slug) : []);
}

/** Opens a shortcut's page as it is tapped: `open(path)`. Answers how to stop; on the web, nothing to stop. */
export function onPhoneShortcut(open) {
  return appShortcuts ? appShortcuts.onShortcut((shortcut) => open(shortcut.path)) : () => {};
}
