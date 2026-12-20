import { addSignOutStep } from "@jskit-ai/auth-web/client/runtime/useSignOut";
import { SHARED_CACHE } from "./sharedIn.js";

// What this browser keeps of the person who signed in, none of it kept by person (D-284): the chats' unsent drafts
// and a message waiting to be sent (useDrafts.js, sendFromOutside.js), the home used last (homeApi.js), the values
// an app's form remembers for its next record (AppForm.vue, one key per app, table and field under APP_FORM_KEYS), and
// what another app shared that no chat took yet (the service worker's cache, sharedIn.js).
// Signing out forgets them all, through the step JSKIT's sign-out runs before the session ends (configured by the main
// client provider), so the next person on the device sees none of them. What isn't the person's own (the theme, the
// shell's layout, the reminders' choice) stays.
// A copy built on Mercbot that shows JSKIT's sign-in screen has one more: the account that screen remembers, its address
// and name offered next time ("Welcome back"). It is kept only by the person's choice, Remember me on this device, which
// the screen records in the account it keeps (`chosen: true`); signing out forgets one without it, as the sign-in
// screen does before it offers one (forgetAccountUnlessRemembered). JSKIT's screen records no choice yet (its box is
// ticked by default), so until it does every remembered account is forgotten.

/** The chats' unsent drafts, by chat. */
export const DRAFTS_KEY = "mercbot.chatDrafts";
/** A message left to send in a chat as it opens (sendFromOutside.js). */
export const SEND_KEY = "mercbot.chatSend";
/** The home used last on this device. */
export const LAST_HOME_KEY = "mercbot.lastHome";
/** The start of every key an app's form remembers a value under: `mercbot.app.<app>.<table>.<field>`. */
export const APP_FORM_KEYS = "mercbot.app.";
/** The account JSKIT's sign-in screen remembers on this device (auth-web's rememberedAccountStorage.js). */
const REMEMBERED_ACCOUNT_KEY = "auth.rememberedAccount";

// readable-check: allow module-state - shared resource: the drafts every open shell holds, forgotten with the stored ones
const openDrafts = new Set();
// readable-check: allow module-state - shared resource: the sign-out step this page added, released when set up again
let releaseSignOut = () => {};

/**
 * Adds what forgets an open shell's drafts at sign-out, so it saves none back; returns what removes it.
 * @param {() => void} forget
 */
export function forgetWithSignOut(forget) {
  openDrafts.add(forget);
  return () => {
    openDrafts.delete(forget);
  };
}

/**
 * Forgets the account JSKIT's sign-in screen remembers, unless the person chose Remember me on this device. A browser
 * that refuses its storage keeps no account to forget.
 */
export function forgetAccountUnlessRemembered() {
  try {
    const storage = window.localStorage;
    const remembered = storage.getItem(REMEMBERED_ACCOUNT_KEY);
    if (remembered !== null && !chosen(remembered)) storage.removeItem(REMEMBERED_ACCOUNT_KEY);
  } catch {
    // Nothing kept, or nothing that can be removed.
  }
}

/** Whether a remembered account was kept by the person's choice: `chosen: true` in what JSKIT stored. */
function chosen(remembered) {
  try {
    return JSON.parse(remembered)?.chosen === true;
  } catch {
    return false;
  }
}

/** Forgets the person on this device. A browser that refuses its storage keeps nothing to forget, and never stops it. */
async function forgetPerson() {
  for (const forget of [...openDrafts]) forget();
  try {
    const storage = window.localStorage;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) {
      if (key === DRAFTS_KEY || key === SEND_KEY || key === LAST_HOME_KEY || key?.startsWith(APP_FORM_KEYS)) storage.removeItem(key);
    }
  } catch {
    // Nothing kept, or nothing that can be removed: the sign-out goes on.
  }
  forgetAccountUnlessRemembered();
  try {
    await globalThis.caches?.delete(SHARED_CACHE);
  } catch {
    // A browser without caches kept nothing shared.
  }
}

/** Adds the sign-out step that forgets the person on this device, once however often it is called. */
export function configureSignOutForgets() {
  releaseSignOut();
  releaseSignOut = addSignOutStep(forgetPerson);
}
