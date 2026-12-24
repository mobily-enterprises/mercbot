// Mercbot's service worker (D-133): what makes Mercbot an app people install from the website. It keeps the offline
// page and the built files Vite names by their content, so the app starts at once and an outage shows a page of its
// own; it never keeps a page, the API, an event stream or an upload, nor an earlier release's built files. It receives
// what another app shares into Mercbot. JSKIT's worker, loaded first, shows the notifications the server pushes, with
// Mercbot's icon and badge and the unread count on the app's icon, and opens their chat (push-web, D-262). A new
// release takes over as soon as it loads.

/* global importScripts -- a service worker's own, which loads JSKIT's worker */
self.JSKIT_PUSH = { icon: "/app-icons/icon-192.png", badge: "/app-icons/badge-96.png" };
// readable-check: allow no-raw-network - platform object: a service worker loading JSKIT's worker, a plain file the server serves
importScripts("/jskit-sw.js");
// What a copy built on Mercbot adds to the worker (src/public/sw-extensions.js, which such a copy replaces whole):
// the first path segments of its own pages outside the app.
// readable-check: allow no-raw-network - platform object: a service worker loading the copy's additions, a plain file the server serves
importScripts("/sw-extensions.js");

// The release this worker came with: a release's build writes it here (server/lib/workerRelease.js), so each release's
// worker is a new one, which the browser installs. Its built files are kept in a cache of that release's own, and
// activating drops every other: each release's file names are new, so a cache kept across releases would grow by
// every release's files. Unbuilt (a development server) it stays "development".
const RELEASE = "development";
const OFFLINE_CACHE = "mercbot-offline-v1";
const ASSETS_CACHE = `mercbot-assets-${RELEASE}`;
// The page reads shares from the same cache (src/components/mercbot/sharedIn.js): the two names stay alike
// (serviceWorkerShares.test.js holds them to it).
const SHARED_CACHE = "mercbot-shared";
const OFFLINE_PAGE = "/offline.html";
// The offline page and what it shows, kept when the worker installs.
const OFFLINE_FILES = [OFFLINE_PAGE, "/offline.js", "/app-icons/icon-192.png"];
// Shared files wait this long for a chat to be chosen; the page reads none older (src/components/mercbot/sharedIn.js's
// SHARED_FOR_MS): the two stay alike (serviceWorkerShares.test.js holds them to it).
const SHARED_FOR_MS = 60 * 60 * 1000;
// What one share may hold (the person, 2026-12-06): any site can send the person here, as the system's share sheet
// does, so one share can't fill Mercbot's storage. The page says these in its own words (MercbotAppDevice.vue): the
// numbers stay alike.
const SHARE_FILES = 10;
const SHARE_BYTES = 100 * 1024 * 1024;
// A request's body is a little more than its files (the form's own parts): one far past the cap is refused unread.
const FORM_ROOM_BYTES = 1024 * 1024;

// readable-check: allow released-listeners - shared resource: the service worker's install events, for its whole life
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(OFFLINE_CACHE)
    .then((cache) => cache.addAll(OFFLINE_FILES.map((file) => new Request(file, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

// readable-check: allow released-listeners - shared resource: the service worker's activate events, for its whole life
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keep = new Set([OFFLINE_CACHE, ASSETS_CACHE, SHARED_CACHE]);
    for (const name of await caches.keys()) {
      if (!keep.has(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

/**
 * The first path segments that are never the app's own pages: the API, public apps, public pages, and the copy's own
 * pages outside the app (sw-extensions.js otherPages). A list that isn't single segments stops the worker.
 */
const OTHER_PAGES = self.MERCBOT_WORKER_EXTENSIONS?.otherPages ?? [];
if (!Array.isArray(OTHER_PAGES) || !OTHER_PAGES.every((segment) => typeof segment === "string" && /^[a-z0-9][a-z0-9-]*$/u.test(segment))) {
  throw new Error(`sw-extensions.js otherPages must be a list of single path segments, such as ["desk"], not ${JSON.stringify(OTHER_PAGES)}`);
}
const NOT_APP_PAGES = new Set(["api", "a", "p", ...OTHER_PAGES]);

/** Whether a path is the app's own page, which may fall back to the offline page: never the API or a public page. */
const isAppPage = (url) => !NOT_APP_PAGES.has(url.pathname.split("/")[1]);

// readable-check: allow released-listeners - shared resource: the service worker's fetch events, for its whole life
self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.method === "POST" && url.pathname === "/share") {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== "GET") return;
  if (request.mode === "navigate" && isAppPage(url)) {
    // readable-check: allow no-raw-network - platform object: a service worker's own fetch, in a plain file the server serves, where no page client can be imported
    event.respondWith(fetch(request).catch(async () => (await caches.match(OFFLINE_PAGE)) || Response.error()));
    return;
  }
  // The offline page's own script and icon, from the worker's copy when the network can't give them: the browser's
  // cache asks the server again before using them, so offline the page would stand without its Try again.
  if (OFFLINE_FILES.includes(url.pathname)) {
    // readable-check: allow no-raw-network - platform object: a service worker's own fetch, in a plain file the server serves, where no page client can be imported
    event.respondWith(fetch(request).catch(async () => (await caches.match(url.pathname)) || Response.error()));
    return;
  }
  // A release's built files are named by their content, and the server says so (`immutable`), so one kept is right for
  // good. A development server's bundle under the same path isn't (its /assets/index.js changes with every rebuild):
  // without `immutable` a file is never kept, or a page would start old code against a newer server's chunks.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith((async () => {
      const cache = await caches.open(ASSETS_CACHE);
      const kept = await cache.match(request);
      if (kept) return kept;
      // readable-check: allow no-raw-network - platform object: a service worker's own fetch, in a plain file the server serves, where no page client can be imported
      const response = await fetch(request);
      if (response.ok && /\bimmutable\b/u.test(response.headers.get("cache-control") || "")) cache.put(request, response.clone());
      return response;
    })());
  }
});

/**
 * What another app shares into Mercbot: its title, text, link and files are kept under a one-time key, and the app
 * opens to choose the chat they go to (the shell's share picker, which reads and deletes them). A share of more than
 * SHARE_FILES files or SHARE_BYTES in all keeps nothing: the app opens saying which (`refused=files` or `size`).
 */
async function receiveShare(request) {
  const refused = (why) => Response.redirect(new URL(`/?go=share&refused=${why}`, self.location.origin).href, 303);
  const form = await shareForm(request);
  if (!form) return refused("size");
  const files = form.getAll("files").filter((file) => file && typeof file === "object" && file.size >= 0);
  if (files.length > SHARE_FILES) return refused("files");
  if (files.reduce((total, file) => total + file.size, 0) > SHARE_BYTES) return refused("size");
  const key = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const cache = await caches.open(SHARED_CACHE);
  const text = { title: String(form.get("title") || ""), text: String(form.get("text") || ""), url: String(form.get("url") || "") };
  await cache.put(`/shared/${key}/meta`, new Response(JSON.stringify({ ...text, files: files.map((file) => ({ name: file.name, type: file.type })), at: Date.now() })));
  await Promise.all(files.map((file, index) => cache.put(`/shared/${key}/${index}`, new Response(file, { headers: { "content-type": file.type || "application/octet-stream" } }))));
  await dropOldShares(cache);
  return Response.redirect(new URL(`/?go=share&key=${key}`, self.location.origin).href, 303);
}

/**
 * A share's form, or null when its body is more than SHARE_BYTES and the form's room: refused by its announced length
 * before anything is read, and otherwise counted as it is read, so a body that announces no length (or a wrong one) is
 * never held past the cap.
 */
async function shareForm(request) {
  const cap = SHARE_BYTES + FORM_ROOM_BYTES;
  if (Number(request.headers.get("content-length")) > cap) return null;
  // A browser whose requests have no readable body (request.body) gives the form as it reads it.
  if (!request.body) return request.formData();
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > cap) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return new Response(body, { headers: { "content-type": request.headers.get("content-type") || "" } }).formData();
}

async function dropOldShares(cache) {
  for (const request of await cache.keys()) {
    if (!request.url.endsWith("/meta")) continue;
    const meta = await (await cache.match(request))?.json().catch(() => null);
    if (meta && Date.now() - meta.at > SHARED_FOR_MS) {
      const prefix = request.url.slice(0, -"meta".length);
      for (const entry of await cache.keys()) if (entry.url.startsWith(prefix)) await cache.delete(entry);
    }
  }
}
