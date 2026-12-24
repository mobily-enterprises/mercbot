import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { releaseOf, stampWorker } from "../../server/lib/workerRelease.js";

// Mercbot's service worker (src/public/sw.js, D-133), run as the browser runs it, with JSKIT's worker it loads first
// (push-web's jskit-sw.js, D-262), around a stand-in of the worker's world: its caches, its windows and the network.
// What it keeps and never keeps, the offline page, a pushed notification with Mercbot's icon and badge and the icon's
// count, opening one at its chat, and what another app shares.

const ORIGIN = "https://mercbot.example.test";
const unbuilt = await readFile(new URL("../../src/public/sw.js", import.meta.url), "utf8");
const jskitWorker = await readFile(new URL("../../node_modules/@jskit-ai/push-web/src/client/serviceWorker/jskit-sw.js", import.meta.url), "utf8");
// What a copy built on Mercbot adds to the worker (src/public/sw-extensions.js, which it loads after JSKIT's): nothing,
// in Mercbot's own.
const ownExtensions = await readFile(new URL("../../src/public/sw-extensions.js", import.meta.url), "utf8");
// The worker as a release's build writes it (vite.config.mjs, server/lib/workerRelease.js): named by its built files.
const RELEASE_FILES = ["assets/app-abc123.js", "assets/app-def456.css", "index.html"];
const source = stampWorker(unbuilt, RELEASE_FILES);
const ASSETS = `mercbot-assets-${releaseOf(RELEASE_FILES)}`;

/**
 * The worker in a world of its own: `online` says whether the network answers. The network marks a built file
 * `immutable`, as a release's server does for the files Vite names by their content, except the paths in `changing`,
 * as a development server serves its bundle. `extensions` is the copy's sw-extensions.js, Mercbot's own unless given.
 */
function startWorker({ online = true, windows = [], changing = [], worker = source, extensions = ownExtensions } = {}) {
  const listeners = new Map();
  const posted = [];
  const stores = new Map();
  const shown = [];
  const badges = [];
  const opened = [];
  const fetched = [];
  const cacheOf = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    const key = (request) => new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
    return {
      addAll: async (requests) => requests.forEach((request) => entries.set(key(request), new Response(`kept ${key(request)}`))),
      put: async (request, response) => entries.set(key(request), response),
      match: async (request) => entries.get(key(request))?.clone(),
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
      delete: async (request) => entries.delete(key(request))
    };
  };
  const self = {
    location: new URL(ORIGIN),
    // Every listener of a type runs, in the order added: JSKIT's, then Mercbot's.
    addEventListener: (type, listener) => listeners.set(type, [...(listeners.get(type) || []), listener]),
    skipWaiting: async () => {},
    registration: { showNotification: async (title, options) => shown.push({ title, ...options }) },
    navigator: { setAppBadge: async (count) => badges.push(count), clearAppBadge: async () => badges.push(0) },
    clients: {
      claim: async () => {},
      matchAll: async () => windows,
      openWindow: async (url) => opened.push(url)
    }
  };
  const context = vm.createContext({
    self,
    caches: { open: async (name) => cacheOf(name), keys: async () => [...stores.keys()], delete: async (name) => stores.delete(name), match: async (request) => {
      for (const name of stores.keys()) {
        const found = await cacheOf(name).match(request);
        if (found) return found;
      }
      return undefined;
    } },
    fetch: async (request) => {
      const path = new URL(typeof request === "string" ? request : request.url, ORIGIN).pathname;
      fetched.push(path);
      if (!online) throw new TypeError("Failed to fetch");
      const built = path.startsWith("/assets/") && !changing.includes(path);
      return new Response("from the network", { status: 200, headers: built ? { "cache-control": "public, max-age=31536000, immutable" } : {} });
    },
    // A worker's relative addresses are its origin's.
    Request: class extends Request {
      constructor(input, init) {
        super(typeof input === "string" ? new URL(input, ORIGIN).href : input, init);
      }
    },
    Response,
    URL,
    Date,
    Math,
    Promise,
    JSON,
    Number,
    String,
    Set,
    Object,
    Array,
    console,
    // A worker's own timers, Web Crypto and channels, which JSKIT's worker offers a tap to the page with (push-web 0.1.13).
    crypto,
    MessageChannel,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  });
  const loaded = [];
  context.importScripts = (url) => {
    loaded.push(url);
    assert.ok(["/jskit-sw.js", "/sw-extensions.js"].includes(url), `the worker loads JSKIT's and the copy's, from the site itself, not ${url}`);
    vm.runInContext(url === "/jskit-sw.js" ? jskitWorker : extensions, context);
  };
  vm.runInContext(worker, context);
  assert.deepEqual(loaded, ["/jskit-sw.js", "/sw-extensions.js"], "JSKIT's worker first, then the copy's additions");
  /** Fires an event at the worker and waits for what it said it's doing (waitUntil, respondWith). */
  async function fire(type, fields) {
    const pending = [];
    let answer;
    const event = { ...fields, waitUntil: (work) => pending.push(work), respondWith: (work) => { answer = work; } };
    for (const listener of listeners.get(type) || []) listener(event);
    await Promise.all(pending);
    return answer === undefined ? undefined : await answer;
  }
  return { fire, stores, shown, badges, opened, fetched, posted };
}

/** A fetch event for `path`: a page's navigation or another request. */
function fetchEvent(path, { method = "GET", mode = "navigate", body } = {}) {
  const request = new Request(`${ORIGIN}${path}`, { method, ...(body ? { body } : {}) });
  Object.defineProperty(request, "mode", { value: mode });
  return { request };
}

test("installing keeps the offline page, and activating drops caches of older releases", async () => {
  const worker = startWorker();
  await worker.fire("install", {});
  assert.deepEqual([...worker.stores.get("mercbot-offline-v1").keys()].map((url) => new URL(url).pathname), [
    "/offline.html",
    "/offline.js",
    "/app-icons/icon-192.png"
  ]);
  worker.stores.set("mercbot-offline-v0", new Map());
  await worker.fire("activate", {});
  assert.equal(worker.stores.has("mercbot-offline-v0"), false);
  assert.equal(worker.stores.has("mercbot-offline-v1"), true);
});

test("offline, a page shows the offline page; the API and public pages never do, and nothing private is kept", async () => {
  const worker = startWorker({ online: false });
  await worker.fire("install", {});
  const page = await worker.fire("fetch", fetchEvent("/w/home?chat=3"));
  assert.equal(await page.text(), `kept ${ORIGIN}/offline.html`);
  for (const path of ["/api/w/home/chats", "/a/home/app", "/p/page"]) {
    assert.equal(await worker.fire("fetch", fetchEvent(path)), undefined, `${path} is the browser's own`);
  }
  assert.equal(await worker.fire("fetch", fetchEvent("/api/session", { mode: "cors" })), undefined, "the API is never answered by the worker");

  const online = startWorker();
  await online.fire("fetch", fetchEvent("/w/home"));
  await online.fire("fetch", fetchEvent("/assets/app-abc123.js", { mode: "cors" }));
  assert.deepEqual([...online.stores.keys()], [ASSETS], "a page is never kept; a built file is");
  await online.fire("fetch", fetchEvent("/assets/app-abc123.js", { mode: "cors" }));
  assert.deepEqual(online.fetched, ["/w/home", "/assets/app-abc123.js"], "a built file kept is read from the cache");
});

test("offline, every other path is an app page, which shows the offline page: Mercbot names no other pages of its own", async () => {
  const worker = startWorker({ online: false });
  await worker.fire("install", {});
  for (const path of ["/desk", "/apps", "/pages/x", "/"]) {
    const page = await worker.fire("fetch", fetchEvent(path));
    assert.equal(await page?.text(), `kept ${ORIGIN}/offline.html`, `${path} is an app page`);
  }
});

test("a copy's own pages outside the app (sw-extensions.js otherPages) are the browser's own too, offline", async () => {
  const worker = startWorker({ online: false, extensions: 'self.MERCBOT_WORKER_EXTENSIONS = { otherPages: ["desk"] };' });
  await worker.fire("install", {});
  for (const path of ["/desk", "/desk/people?x=1"]) {
    assert.equal(await worker.fire("fetch", fetchEvent(path)), undefined, `${path} is the browser's own`);
  }
  const page = await worker.fire("fetch", fetchEvent("/desks"));
  assert.equal(await page.text(), `kept ${ORIGIN}/offline.html`, "a path that only starts with the same letters is an app page");
});

test("a copy's otherPages that aren't single path segments stop the worker, naming the file", () => {
  for (const otherPages of ['"desk"', '["/desk"]', '["a/b"]', '["desk|x"]', '[""]', "[1]"]) {
    assert.throws(() => startWorker({ extensions: `self.MERCBOT_WORKER_EXTENSIONS = { otherPages: ${otherPages} };` }),
      { message: /^sw-extensions\.js otherPages must be a list of single path segments/u }, otherPages);
  }
});

// In Preview a development server serves its bundle under /assets/ too, /assets/index.js changing with every rebuild
// and not marked immutable: a copy kept would start old code against the newer server's chunks, which leave out what
// the page should already have (Vite's MissingFactoryError, and the app never starts).
test("a file the server doesn't mark immutable, a development bundle's, is never kept; the first release's cache, which kept them, goes", async () => {
  const worker = startWorker({ changing: ["/assets/index.js"] });
  await worker.fire("install", {});
  await worker.fire("fetch", fetchEvent("/assets/index.js", { mode: "cors" }));
  await worker.fire("fetch", fetchEvent("/assets/index.js", { mode: "cors" }));
  assert.deepEqual(worker.fetched.filter((path) => path.startsWith("/assets/")), ["/assets/index.js", "/assets/index.js"], "each load asks the server");
  assert.equal(worker.stores.get(ASSETS)?.size ?? 0, 0);

  worker.stores.set("mercbot-assets", new Map([[`${ORIGIN}/assets/index.js`, new Response("old code")]]));
  await worker.fire("activate", {});
  assert.equal(worker.stores.has("mercbot-assets"), false, "the stale copies are dropped");
});

// Each release's built files have names of their own, so a cache kept across releases grows by a release's files
// (about 5 MB) with every one. The build names the worker's cache by its release, which also makes each release's
// worker a new one the browser installs; activating, it drops the last release's.
test("a new release's worker, activating, drops the built files the last release's kept", async () => {
  const last = startWorker();
  await last.fire("install", {});
  await last.fire("activate", {});
  await last.fire("fetch", fetchEvent("/assets/app-abc123.js", { mode: "cors" }));
  assert.equal(last.stores.get(ASSETS)?.size, 1);

  const nextFiles = ["assets/app-fed987.js", "assets/app-def456.css", "index.html"];
  const next = `mercbot-assets-${releaseOf(nextFiles)}`;
  const worker = startWorker({ worker: stampWorker(unbuilt, nextFiles) });
  for (const [name, entries] of last.stores) worker.stores.set(name, entries);
  await worker.fire("install", {});
  await worker.fire("activate", {});
  assert.deepEqual([...worker.stores.keys()].sort(), ["mercbot-offline-v1"]);
  await worker.fire("fetch", fetchEvent("/assets/app-fed987.js", { mode: "cors" }));
  assert.deepEqual([...worker.stores.keys()].sort(), [next, "mercbot-offline-v1"]);
});

test("a release's worker is named by its built files: the same files give the same worker, others a new one", () => {
  assert.equal(stampWorker(unbuilt, [...RELEASE_FILES].reverse()), source);
  assert.notEqual(stampWorker(unbuilt, ["assets/app-fed987.js", "assets/app-def456.css", "index.html"]), source);
  assert.notEqual(source, unbuilt);
});

test("offline, the offline page's own script and icon come from the worker's copy, so its Try again works there", async () => {
  const worker = startWorker({ online: false });
  await worker.fire("install", {});
  for (const path of ["/offline.js", "/app-icons/icon-192.png"]) {
    const answer = await worker.fire("fetch", fetchEvent(path, { mode: "no-cors" }));
    assert.equal(await answer?.text(), `kept ${ORIGIN}${path}`, path);
  }
  const online = startWorker();
  await online.fire("install", {});
  assert.equal(await (await online.fire("fetch", fetchEvent("/offline.js", { mode: "no-cors" }))).text(), "from the network", "online, the server's own");
});

test("a pushed notification shows with its chat's group as its tag, Mercbot's icon and badge, and sets the icon's count", async () => {
  const worker = startWorker();
  const message = { kind: "messages", title: "Chef in Kitchen", body: "Dinner at 7?", url: "/w/home?chat=3", group: "chat-3", badge: 2 };
  await worker.fire("push", { data: { json: () => message, text: () => JSON.stringify(message) } });
  const shown = JSON.parse(JSON.stringify(worker.shown.map(({ title, body, tag, renotify, icon, badge, data }) => ({ title, body, tag, renotify, icon, badge, data }))));
  assert.deepEqual(shown, [{
    title: "Chef in Kitchen",
    body: "Dinner at 7?",
    tag: "chat-3",
    renotify: true,
    icon: "/app-icons/icon-192.png",
    badge: "/app-icons/badge-96.png",
    data: { url: "/w/home?chat=3", data: {} }
  }]);
  assert.deepEqual(worker.badges, [2]);
  await worker.fire("push", { data: { json: () => ({ ...message, badge: 0 }), text: () => "" } });
  assert.deepEqual(worker.badges, [2, 0], "no unread chats clears the count");
});

test("opening a notification takes the window already open to its chat, even one that can't be focused, else opens one", async () => {
  // The page's push-web takes the tap and says so on the port the worker gives it, as a page that has started does.
  const window = {
    url: `${ORIGIN}/w/home`,
    focus: async () => { throw new Error("Not allowed to focus a window."); },
    postMessage: (message, [port]) => {
      posted.push(message);
      port.postMessage("taken");
    }
  };
  const posted = [];
  const worker = startWorker({ windows: [window] });
  const notification = { data: { url: "/w/home?chat=3", data: {} }, close: () => {} };
  await worker.fire("notificationclick", { notification, action: "" });
  // Through JSON: what the worker makes is an object of its own world, whose prototype isn't this test's.
  // Once (each post names the tap by its id), with the chat's address.
  assert.deepEqual(JSON.parse(JSON.stringify(posted)).map(({ id, ...tap }) => [typeof id, tap]),
    [["string", { type: "jskit-push-tap", url: "/w/home?chat=3", action: "", data: {} }]], "the page's push-web opens the chat");

  const closed = startWorker({ windows: [] });
  await closed.fire("notificationclick", { notification, action: "" });
  assert.deepEqual(closed.opened, ["/w/home?chat=3"]);
});

test("a notification opens only Mercbot's own pages: an address on another site opens Mercbot's start instead", async () => {
  const posted = [];
  const window = {
    url: `${ORIGIN}/w/home`,
    focus: async () => {},
    postMessage: (message, [port]) => {
      posted.push(message.url);
      port.postMessage("taken");
    }
  };
  const worker = startWorker({ windows: [window] });
  for (const url of ["https://evil.example/sign-in", "//evil.example/x", "javascript:alert(1)"]) {
    await worker.fire("notificationclick", { notification: { data: { url }, close: () => {} }, action: "" });
  }
  assert.deepEqual(posted, ["/", "/", "/"]);
});

test("what another app shares is kept for the app to read, which opens to choose the chat", async () => {
  const worker = startWorker();
  const form = new FormData();
  form.append("title", "Dinner ideas");
  form.append("url", "https://example.test/recipe");
  form.append("files", new File(["oak, pine"], "woods.txt", { type: "text/plain" }));
  const answer = await worker.fire("fetch", fetchEvent("/share", { method: "POST", body: form }));
  assert.equal(answer.status, 303);
  const key = new URL(answer.headers.get("location"), ORIGIN).searchParams.get("key");
  assert.match(new URL(answer.headers.get("location"), ORIGIN).search, /^\?go=share&key=[a-z0-9]+$/u);
  const shared = worker.stores.get("mercbot-shared");
  const meta = await shared.get(`${ORIGIN}/shared/${key}/meta`).clone().json();
  assert.deepEqual([meta.title, meta.text, meta.url, meta.files], ["Dinner ideas", "", "https://example.test/recipe", [{ name: "woods.txt", type: "text/plain" }]]);
  assert.equal(await shared.get(`${ORIGIN}/shared/${key}/0`).clone().text(), "oak, pine");
});

// A share is capped (the person, 2026-12-06): at most 10 files and 100 MB in all, so a page that sends the person to
// /share (any site can, as the system's share sheet does) can't fill Mercbot's storage. One past either is refused
// before anything of it is kept, and the app opens saying which (MercbotAppDevice.vue).
const MB = 1024 * 1024;

/** What sharing `files` answers: the address it opens, and what the shares' cache holds after. */
async function shareFiles(files) {
  const worker = startWorker();
  const form = new FormData();
  form.append("title", "Holiday photos");
  for (const file of files) form.append("files", file);
  const answer = await worker.fire("fetch", fetchEvent("/share", { method: "POST", body: form }));
  return { status: answer.status, opens: new URL(answer.headers.get("location"), ORIGIN).search, kept: worker.stores.get("mercbot-shared")?.size ?? 0 };
}

test("a share of more than 10 files is refused, and nothing of it is kept", async () => {
  const files = Array.from({ length: 11 }, (_, index) => new File([`photo ${index}`], `photo-${index}.jpg`, { type: "image/jpeg" }));
  assert.deepEqual(await shareFiles(files), { status: 303, opens: "?go=share&refused=files", kept: 0 });
  assert.equal((await shareFiles(files.slice(0, 10))).opens.startsWith("?go=share&key="), true, "10 files are kept");
});

test("a share of more than 100 MB in all is refused, and nothing of it is kept", async () => {
  const half = new Uint8Array(50 * MB);
  const files = [new File([half], "a.mov", { type: "video/quicktime" }), new File([half, new Uint8Array(1)], "b.mov", { type: "video/quicktime" })];
  assert.deepEqual(await shareFiles(files), { status: 303, opens: "?go=share&refused=size", kept: 0 });
});
