import { reactive } from "vue";
import { serverUrl, signedUrl } from "@jskit-ai/http-web/client";
import { runsInNativeApp } from "./nativeApp.js";

// The address a picture, a sound, a download link or a screenshot takes for one of the server's paths. On the web the
// page comes from the server and sends its cookie, so it is the path itself (serverUrl). Inside a phone app an <img>,
// an <audio> or a link sends no credentials, so it is a signed link to the path (http-web's signedUrl, which lasts 5
// minutes): "" until the link arrives, which a screen reading this shows as it does a picture still loading, and the
// link again a while before it ends, so a screen left open keeps working links.

/** A signed link is asked for again this long after it came, before its 5 minutes end. */
const RENEW_AFTER_MS = 4 * 60 * 1000;

// readable-check: allow module-state - shared resource: the page's signed links, one per path, for every screen showing it
const signed = reactive(new Map());
const asking = new Set();

function sign(path) {
  if (asking.has(path)) return;
  asking.add(path);
  signedUrl(path)
    .then((url) => {
      signed.set(path, url);
      setTimeout(() => signed.delete(path), RENEW_AFTER_MS);
    })
    .catch(() => {})
    .finally(() => asking.delete(path));
}

/**
 * The address to show one of the server's paths at: the path on the web, its signed link inside an app ("" while it is
 * asked for). Reactive: a template or computed reading it shows the link once it comes.
 * @param {string} path a server path, such as "/api/w/home/files/content?path=..."
 * @returns {string}
 */
export function serverAddress(path) {
  if (!path) return "";
  if (!runsInNativeApp()) return serverUrl(path);
  const url = signed.get(path);
  if (!url) sign(path);
  return url || "";
}
