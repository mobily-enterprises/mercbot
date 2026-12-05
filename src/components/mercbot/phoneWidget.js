import { addSignOutStep } from "@jskit-ai/auth-web/client/runtime/useSignOut";

// The phone app's home-screen widget: what waits for the person in the home they are in, kept in the store the widget
// reads (JSKIT's mobile.sharedStore, configured by the main client provider). The widget shows the home, how many chats
// have news, and up to three of them, each opening its chat. Signing out takes them off it, so the next person on the
// phone sees none of them. On the web there is no widget and these do nothing.

/** The key the widget reads its summary under. */
export const WIDGET_SUMMARY_KEY = "summary";
const CHATS_SHOWN = 3;

// readable-check: allow module-state - shared resource: the page's one widget store, which the shell keeps up to date
let sharedStore = null;
// readable-check: allow module-state - shared resource: the summary last written, so an unchanged one is never written again
let lastWritten = "";
// readable-check: allow module-state - shared resource: the sign-out step this page added, released when the store changes
let releaseSignOut = () => {};

/** Takes the app's widget store (JSKIT's mobile.sharedStore), inside a phone app only. */
export function configurePhoneWidget(store) {
  sharedStore = store?.available ? store : null;
  lastWritten = "";
  releaseSignOut();
  releaseSignOut = sharedStore ? addSignOutStep(forgetWidgetSummary) : () => {};
}

/**
 * The sign-out step: the summary is taken out of the widget's store, and the next one is written whatever it reads. A
 * store that fails doesn't stop the sign-out (the person could never sign out), and is said in the log.
 */
async function forgetWidgetSummary() {
  lastWritten = "";
  await sharedStore?.remove(WIDGET_SUMMARY_KEY).catch((error) => console.warn("The phone's widget couldn't be cleared at sign-out.", error));
}

/**
 * The widget's summary of the home at `slug`: its name, how many of its chats have news, and the first three of them.
 * @param {{ slug: string, homeName: string, chats: ReadonlyArray<{ id: string, title?: string, unread?: boolean, archivedAt?: string | null }> }} home
 */
export function widgetSummary({ slug, homeName, chats }) {
  const news = chats.filter((chat) => chat.unread && !chat.archivedAt);
  return {
    home: homeName,
    unread: news.length,
    chats: news.slice(0, CHATS_SHOWN).map((chat) => ({
      title: chat.title || "A chat",
      path: `/w/${encodeURIComponent(slug)}?chat=${encodeURIComponent(chat.id)}`
    }))
  };
}

/** Writes the home's summary for the widget, when it changed. */
export async function showWidgetSummary(home) {
  if (!sharedStore || !home.slug) return;
  const summary = widgetSummary(home);
  const text = JSON.stringify(summary);
  if (text === lastWritten) return;
  lastWritten = text;
  await sharedStore.set(WIDGET_SUMMARY_KEY, summary);
}
