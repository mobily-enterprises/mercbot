import { insideApp } from "@/components/apps/appExit.js";

// The page's scroll on a move between an app's screens (D-161). The screen on show stays until the next one's first
// answers are in (AppFrame.vue `openScreen`), so the page stays where it is too, and goes to the top as the next screen
// shows: the router's own scroll to the top, at the move, showed the screen being left from its top for as long as the
// next one read. Opening an app, leaving it, another app and a step back or forward are the shell's.

// readable-check: allow module-state - shared resource: the page's one router scrolls the page, and the app frame on show says when its next screen shows
let openApp = null;
// readable-check: allow module-state - shared resource: the router's moves waiting for the app frame's next screen
let waiting = [];

function settle(position) {
  const done = waiting;
  waiting = [];
  for (const resolve of done) resolve(position);
}

/** The app whose screens the frame shows now, by its address (null once it goes): a move left waiting goes nowhere. */
export function followAppScreens(base) {
  if (base !== openApp) settle(false);
  openApp = base || null;
}

/** The frame shows the next screen: a move waiting for it goes to the top. */
export const screenShown = () => settle({ top: 0 });

/**
 * The router's scroll behaviour: `shell`'s (JSKIT's `shellScrollBehavior`), but a move between two screens of the open
 * app waits for the next screen to show.
 */
export const appScrollBehavior = (shell) => (to, from, savedPosition) => {
  if (savedPosition || !openApp || to.path === from.path || !insideApp(to.path, openApp) || !insideApp(from.path, openApp)) return shell(to, from, savedPosition);
  return new Promise((resolve) => waiting.push(resolve));
};
