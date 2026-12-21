import { addSignOutStep } from "@jskit-ai/auth-web/client/runtime/useSignOut";

// The phone app's shortcuts (a long press on its icon): the home open now, its Home files and its Apps, kept to the home the
// person is in, and none once they sign out. Inside a phone app JSKIT's mobile capability gives them
// (configurePhoneShortcuts, from the main client provider); on the web there are none and these do nothing.

// readable-check: allow module-state - shared resource: the page's one set of app shortcuts, which the shell keeps up to date
let appShortcuts = null;
// readable-check: allow module-state - shared resource: the sign-out step this page added, released when the shortcuts change
let releaseSignOut = () => {};

/** Takes the app's shortcuts (JSKIT's mobile.appShortcuts), inside a phone app only. */
export function configurePhoneShortcuts(shortcuts) {
  appShortcuts = shortcuts?.available ? shortcuts : null;
  releaseSignOut();
  releaseSignOut = appShortcuts ? addSignOutStep(forgetShortcuts) : () => {};
}

/** The sign-out step: no shortcuts into the home. One the phone refuses doesn't stop the sign-out, and is logged. */
async function forgetShortcuts() {
  await appShortcuts?.set([]).catch((error) => console.warn("The app's shortcuts couldn't be cleared at sign-out.", error));
}

/** The shortcuts for the home at `slug`: the home, its Home files and its Apps. */
export function homeShortcuts(slug) {
  const home = `/w/${encodeURIComponent(slug)}`;
  return [
    { id: "home", title: "Home", description: "Your home's chats", path: home },
    { id: "files", title: "Home files", description: "Your home's files", path: `${home}/files` },
    { id: "apps", title: "Apps", description: "Your home's apps", path: `${home}/apps` }
  ];
}

/** Shows the shortcuts of the home at `slug`, or none when the person is in no home. */
export async function showHomeShortcuts(slug) {
  if (!appShortcuts) return;
  await appShortcuts.set(slug ? homeShortcuts(slug) : []);
}
