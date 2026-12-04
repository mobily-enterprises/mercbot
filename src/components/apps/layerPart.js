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
 * The part's Connect: opens Connect apps on a provider's account (`providers[name].plugin`). Called in the part's setup.
 * @param {Record<string, { plugin: string }>} providers
 */
export function useProviderConnect(providers) {
  const router = useRouter();
  const connectPage = usePaths().page("/connect", { surface: "account" });
  return (provider) => openSignIn(connectPage, { id: providers[provider].plugin }, null, router);
}
