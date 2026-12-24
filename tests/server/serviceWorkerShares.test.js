import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { SHARED_CACHE, SHARED_FOR_MS } from "../../src/components/mercbot/sharedIn.js";

// What another app shares into Mercbot (src/public/sw.js, D-133), the worker run as the browser runs it around a stand-in
// of its caches, beside serviceWorker.test.js: a share whose announced size is far past the cap is refused before its
// body is read, and shares left unchosen for more than an hour are dropped as the next share arrives, on a clock the test
// moves; and its shares' cache and hour are the page's (src/components/mercbot/sharedIn.js). JSKIT's worker, which it
// loads first, is serviceWorker.test.js's subject; here it loads nothing.

const ORIGIN = "https://mercbot.example.test";
const source = await readFile(new URL("../../src/public/sw.js", import.meta.url), "utf8");
const MB = 1024 * 1024;
const MINUTE = 60 * 1000;

/** The worker with its caches (`stores`, by name), its fetch listener and the shares' cache. */
function startWorker() {
  const listeners = new Map();
  const stores = new Map();
  const cacheOf = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const entries = stores.get(name);
    const key = (request) => new URL(typeof request === "string" ? request : request.url, ORIGIN).href;
    return {
      put: async (request, response) => entries.set(key(request), response),
      match: async (request) => entries.get(key(request))?.clone(),
      keys: async () => [...entries.keys()].map((url) => new Request(url)),
      delete: async (request) => entries.delete(key(request))
    };
  };
  const context = vm.createContext({
    self: { location: new URL(ORIGIN), addEventListener: (type, listener) => listeners.set(type, listener) },
    caches: { open: async (name) => cacheOf(name) },
    importScripts: () => {},
    Request: class extends Request {
      constructor(input, init) {
        super(typeof input === "string" ? new URL(input, ORIGIN).href : input, init);
      }
    },
    Response,
    URL,
    // Read when the worker runs: the test's clock (context.mock.timers) once it has enabled it.
    get Date() {
      return globalThis.Date;
    },
    Math,
    Promise,
    JSON,
    Number,
    String,
    Set,
    Object,
    Array
  });
  vm.runInContext(source, context);
  /** What the worker answers a share of `request`. */
  async function share(request) {
    let answer;
    listeners.get("fetch")({ request, respondWith: (work) => { answer = work; } });
    return answer;
  }
  const shared = () => [...(stores.get("mercbot-shared")?.keys() || [])].map((url) => new URL(url).pathname);
  /** A value of the worker's own, by its name (a constant it declares). */
  const own = (name) => vm.runInContext(name, context);
  return { share, shared, own };
}

/** A share's POST of `title` and one small file, as another app's share sheet sends it. */
function shareOf(title) {
  const form = new FormData();
  form.append("title", title);
  form.append("files", new File([`${title} notes`], "notes.txt", { type: "text/plain" }));
  return new Request(`${ORIGIN}/share`, { method: "POST", body: form });
}

/** The one-time key a kept share opens the app with. */
const keyOf = (answer) => new URL(answer.headers.get("location"), ORIGIN).searchParams.get("key");

// The worker can't import the page's module, so each keeps its own copy of the two: they stay alike.
test("the worker keeps shares in the cache the page reads them from, for as long as the page takes them", () => {
  const worker = startWorker();
  assert.deepEqual([worker.own("SHARED_CACHE"), worker.own("SHARED_FOR_MS")], [SHARED_CACHE, SHARED_FOR_MS]);
});

test("a share announcing more than 100 MB and the form's room is refused before its body is read, and nothing is kept", async () => {
  const worker = startWorker();
  const read = [];
  // A request whose body can't be read: the worker answers from its announced length alone.
  const request = {
    url: `${ORIGIN}/share`,
    method: "POST",
    headers: new Headers({ "content-type": "multipart/form-data; boundary=x", "content-length": String(200 * MB) }),
    formData: async () => {
      read.push("formData");
      throw new Error("the share's body was read");
    }
  };
  const answer = await worker.share(request);
  assert.equal(answer.status, 303);
  assert.equal(answer.headers.get("location"), `${ORIGIN}/?go=share&refused=size`);
  assert.deepEqual(read, [], "its body is never read");
  assert.deepEqual(worker.shared(), [], "nothing of it is kept");
});

test("a share that announces no size is refused once its body passes 100 MB and the form's room, and nothing is kept", async () => {
  const worker = startWorker();
  const chunk = new Uint8Array(MB);
  let pulled = 0;
  // A body sent in pieces with no content-length (a cross-site form can post one): far past the cap, never ending.
  const body = new ReadableStream({
    pull(controller) {
      pulled += 1;
      controller.enqueue(chunk);
    }
  });
  const request = {
    url: `${ORIGIN}/share`,
    method: "POST",
    headers: new Headers({ "content-type": "multipart/form-data; boundary=x" }),
    body,
    formData: async () => {
      throw new Error("the share's whole body was read");
    }
  };
  const answer = await worker.share(request);
  assert.equal(answer.headers.get("location"), `${ORIGIN}/?go=share&refused=size`);
  assert.deepEqual(worker.shared(), [], "nothing of it is kept");
  assert.equal(pulled, 103, "read no further than the cap, and the piece after it it was already given");
});

test("a share sent in pieces with no content-length, under the cap, is kept", async () => {
  const worker = startWorker();
  const small = shareOf("Recipes");
  const request = {
    url: small.url,
    method: "POST",
    headers: new Headers({ "content-type": small.headers.get("content-type") }),
    body: small.body,
    formData: async () => {
      throw new Error("read through the worker's own count");
    }
  };
  const answer = await worker.share(request);
  assert.deepEqual(worker.shared(), [`/shared/${keyOf(answer)}/meta`, `/shared/${keyOf(answer)}/0`]);
});

test("a share announcing exactly 100 MB and the form's room is read, and a small one in it is kept", async () => {
  const worker = startWorker();
  const small = shareOf("Recipes");
  const request = {
    url: small.url,
    method: "POST",
    headers: new Headers({ "content-length": String(101 * MB) }),
    formData: () => small.formData()
  };
  const answer = await worker.share(request);
  assert.equal(answer.status, 303);
  assert.deepEqual(worker.shared(), [`/shared/${keyOf(answer)}/meta`, `/shared/${keyOf(answer)}/0`]);
});

test("shares left more than an hour are dropped as the next share arrives; one 59 minutes old stays", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 12, 9, 0) });
  const worker = startWorker();
  const first = keyOf(await worker.share(shareOf("Holiday")));
  context.mock.timers.tick(2 * MINUTE);
  const second = keyOf(await worker.share(shareOf("Dinner")));
  context.mock.timers.tick(59 * MINUTE);
  // The first is now 61 minutes old, the second 59.
  const third = keyOf(await worker.share(shareOf("Garden")));
  assert.deepEqual(worker.shared(), [
    `/shared/${second}/meta`,
    `/shared/${second}/0`,
    `/shared/${third}/meta`,
    `/shared/${third}/0`
  ]);
  assert.notEqual(first, second);
});

test("a share exactly an hour old is kept as the next share arrives", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 12, 9, 0) });
  const worker = startWorker();
  const first = keyOf(await worker.share(shareOf("Holiday")));
  context.mock.timers.tick(60 * MINUTE);
  const second = keyOf(await worker.share(shareOf("Dinner")));
  assert.deepEqual(worker.shared(), [`/shared/${first}/meta`, `/shared/${first}/0`, `/shared/${second}/meta`, `/shared/${second}/0`]);
});
