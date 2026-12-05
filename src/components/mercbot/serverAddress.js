import { reactive } from "vue";
import { serverUrl, signedUrl } from "@jskit-ai/http-web/client";
import { runsInNativeApp } from "./nativeApp.js";

// The address a picture, a sound, a download link or a screenshot takes for one of the server's paths. On the web the
// page comes from the server and sends its cookie, so it is the path itself (serverUrl). Inside a phone app an <img>,
// an <audio> or a link sends no credentials, so it is a signed link to the path (http-web's signedUrl, which lasts 5
// minutes): "" until the first link arrives, which a screen reading this shows as it does a picture still loading. A
// while before a link ends it goes stale: the next screen reading it asks for the next link and keeps the one it has
// until that comes, so a picture on show never goes blank and loads again. A link nothing read again goes once its 5
// minutes end, so the page keeps no links it no longer shows.

/** A link goes stale this long after it came, before its 5 minutes end. */
const RENEW_AFTER_MS = 4 * 60 * 1000;
/** How long a signed link lasts (auth-web's default). */
const LINK_LASTS_MS = 5 * 60 * 1000;

// readable-check: allow module-state - shared resource: the page's signed links, one per path ({ url, stale }), for every screen showing it
const signed = reactive(new Map());
const asking = new Set();

function sign(path) {
  if (asking.has(path)) return;
  asking.add(path);
  signedUrl(path)
    .then((url) => {
      const link = { url, stale: false };
      signed.set(path, link);
      // A link left as it came (no newer one meanwhile): stale, then gone once it no longer opens anything.
      const still = () => signed.get(path)?.url === url;
      setTimeout(() => still() && signed.set(path, { url, stale: true }), RENEW_AFTER_MS);
      setTimeout(() => still() && signed.delete(path), LINK_LASTS_MS);
    })
    .catch(() => {})
    .finally(() => asking.delete(path));
}

/**
 * The address to show one of the server's paths at: the path on the web, its signed link inside an app ("" while the
 * first is asked for, the last one while the next is). Reactive: a template or computed reading it shows the link once
 * it comes, and asks for the next one as it goes stale.
 * @param {string} path a server path, such as "/api/w/home/files/content?path=..."
 * @returns {string}
 */
export function serverAddress(path) {
  if (!path) return "";
  if (!runsInNativeApp()) return serverUrl(path);
  const link = signed.get(path);
  if (!link || link.stale) sign(path);
  return link?.url || "";
}
