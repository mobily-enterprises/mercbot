import { useRouter } from "vue-router";
import { serverUrl } from "@jskit-ai/http-web/client";
import { usePaths } from "@jskit-ai/shell-web/client/navigation/usePaths";
import { openSignIn } from "@/components/mercbot/pluginsApi.js";

// What the home's layer parts share (AppCalendars.vue, D-246; AppAddressBooks.vue, D-249): a provider's logo from the
// server, how long ago a linked thing last synced, and the way to connect a provider's account.

/** A provider's logo, as a tile, from the server (inside an app too). */
export const providerLogo = (plugin) => serverUrl(`/api/plugins/${plugin}/logo.svg?tile=1`);

/** "Synced just now", or how many minutes ago. */
export function syncedWords(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return minutes < 1 ? "Synced just now" : `Synced ${minutes} min ago`;
}

/**
 * What a part says of a provider it can't reach: that the app isn't allowed to use it yet, and who allows it (no Connect,
 * which wouldn't help), or the provider's own words, with Connect.
 * @param {{ problem: string, notAllowed?: boolean }} problem as the layer answers it
 * @param {string} name the provider's name ("Google Calendar")
 */
export function problemWords(problem, name) {
  if (problem.notAllowed) {
    return { text: `This app isn't allowed to use ${name} yet. A home's owner or admin turns it on in the app's Logic tab, under Connected apps its scripts may use.`, connect: false };
  }
  const text = String(problem.problem || "");
  return { text: `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/u.test(text) ? "" : "."}`, connect: true };
}

/**
 * The part's Connect: opens Connect apps on a provider's account (`providers[name].plugin`). Called in the part's setup.
 * @param {Record<string, { plugin: string }>} providers
 */
export function useProviderConnect(providers) {
  const router = useRouter();
  const connectPage = usePaths().page("/connect", { surface: "account" });
  return (provider) => openSignIn(connectPage, { id: providers[provider].plugin }, null, router);
}
