// A button's open, copy and share (D-334), carried out on the person's device once the server handed them back as
// effects (runtime.js): an address opens, only of the kinds a step may open (checked again here, as a formula worked
// it out), words go on the clipboard, and a share opens the device's share sheet, or copies its words and address where
// there is none. What the screen's snackbar then says, if anything, is the answer.

import { openable, webAddress } from "@local/apps/shared";
import { copyToClipboard, openAddress, shareWithDevice } from "@/browser.js";

const COPY_REFUSED = { words: "This browser didn't let the words be copied.", colour: "error" };

/**
 * Carries out one open, copy or share effect.
 * @param {{ open?: string, copy?: string, share?: { text: string, url?: string } }} effect
 * @returns {Promise<{ words: string, colour?: string } | null>} what the snackbar says, or null for nothing
 */
export async function deviceStep(effect) {
  if (effect.open !== undefined) {
    if (!openable(effect.open)) return { words: "This address can't be opened.", colour: "error" };
    openAddress(effect.open.trim());
    return null;
  }
  if (effect.copy !== undefined) {
    if (!String(effect.copy).trim()) return { words: "There's nothing to copy." };
    return (await copyToClipboard(String(effect.copy))) ? { words: "Copied" } : COPY_REFUSED;
  }
  const text = String(effect.share?.text ?? "");
  const url = webAddress(effect.share?.url) ? effect.share.url.trim() : "";
  const shared = await shareWithDevice({ text, ...(url ? { url } : {}) });
  if (shared !== "unshared") return null;
  return (await copyToClipboard([text, url].filter(Boolean).join(" "))) ? { words: "Copied to share" } : COPY_REFUSED;
}

/** Whether an effect is one of these. */
export const isDeviceStep = (effect) => effect?.open !== undefined || effect?.copy !== undefined || effect?.share !== undefined;

/** What a value's link opens in (AppField, AppList): a web page in a new tab, anything else in the device's own app. */
export const linkTarget = (href) => (webAddress(href) ? { target: "_blank", rel: "noopener noreferrer" } : {});
