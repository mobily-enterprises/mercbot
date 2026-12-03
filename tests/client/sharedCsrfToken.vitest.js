import { afterEach, describe, expect, it, vi } from "vitest";

// One CSRF token for the page (Speed pass, M2-3, A-3): Mercbot's API clients share one HTTP client (httpClient.js), and a
// file sent by fetch (a chat's attachment, filesApi.uploadFile) or by XMLHttpRequest (a record's file, uploadFile.js)
// takes its token, so the session is read once, not once per client and once per file. A token the server refuses is
// read again and the file sent once more. The server is a stand-in: the session route answers a token, the upload
// routes and the rest answer as the test says.
const world = vi.hoisted(() => ({ calls: [], token: "t1", refuseFirstUpload: false }));
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const REFUSED = { error: "Invalid CSRF token.", code: "FST_CSRF_INVALID_TOKEN" };

function server() {
  vi.stubGlobal("fetch", vi.fn(async (url, options = {}) => {
    const address = String(url);
    const token = options.headers?.["csrf-token"] ?? new Headers(options.headers || {}).get("csrf-token");
    world.calls.push({ method: options.method || "GET", address, token });
    if (address === "/api/session") return json({ csrfToken: world.token });
    // Connect apps' changes answer the home's state with the catalogue's version, and the catalogue is read by it.
    if (address.startsWith("/api/plugins/catalogue")) return json({ plugins: [] });
    if (address.startsWith("/api/w/you/plugins/")) return json({ plugins: [], catalogue: "c1" });
    if (address.includes("/upload") && world.refuseFirstUpload) {
      world.refuseFirstUpload = false;
      return json(REFUSED, 403);
    }
    return json({});
  }));
  vi.stubGlobal("XMLHttpRequest", class {
    upload = {};
    headers = {};
    open(method, address) {
      Object.assign(this, { method, address });
    }
    setRequestHeader(name, value) {
      this.headers[name] = value;
    }
    send() {
      world.calls.push({ method: this.method, address: this.address, token: this.headers["csrf-token"] });
      const refused = world.refuseFirstUpload;
      world.refuseFirstUpload = false;
      Object.assign(this, { status: refused ? 403 : 200, responseText: JSON.stringify(refused ? REFUSED : {}) });
      this.onload();
    }
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  world.calls = [];
  world.token = "t1";
  world.refuseFirstUpload = false;
});

async function clients() {
  const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
  setCurrentHome("you");
  return {
    chatsApi: (await import("../../src/components/mercbot/chatsApi.js")).chatsApi,
    pluginsApi: (await import("../../src/components/mercbot/pluginsApi.js")).pluginsApi,
    appsApi: (await import("../../src/components/apps/appsApi.js")).appsApi,
    filesApi: await import("../../src/components/mercbot/filesApi.js"),
    uploadFile: (await import("../../src/components/apps/uploadFile.js")).uploadFile
  };
}
const file = () => new File(["hello"], "notes.txt", { type: "text/plain" });
const sessionReads = () => world.calls.filter((call) => call.address === "/api/session").length;

describe("the page's CSRF token", () => {
  it("is read from the session once for the chats', apps', BotApps' clients and four files sent, not seven times", async () => {
    server();
    const { chatsApi, pluginsApi, appsApi, filesApi, uploadFile } = await clients();
    await chatsApi.create({ kind: "public", title: "Plans", people: [], bots: [] });
    await pluginsApi.install("gmail");
    await appsApi.setBuilder("4");
    await filesApi.uploadFile(null, file());
    await filesApi.uploadFile(null, file());
    await uploadFile("/api/w/you/app-data/files", file());
    await uploadFile("/api/w/you/app-data/files", file());
    expect(sessionReads()).toBe(1);
    expect(world.calls.filter((call) => call.method !== "GET").map((call) => call.token)).toEqual(["t1", "t1", "t1", "t1", "t1", "t1", "t1"]);
  });

  it("is read again and the chat's file sent once more when the server refuses it", async () => {
    server();
    const { chatsApi, filesApi } = await clients();
    await chatsApi.create({ kind: "public", title: "Plans", people: [], bots: [] });
    world.token = "t2";
    world.refuseFirstUpload = true;
    await filesApi.uploadFile(null, file());
    expect(sessionReads()).toBe(2);
    expect(world.calls.filter((call) => call.address.includes("/upload")).map((call) => call.token)).toEqual(["t1", "t2"]);
  });

  it("is read again and a record's file sent once more when the server refuses it", async () => {
    server();
    const { chatsApi, uploadFile } = await clients();
    await chatsApi.create({ kind: "public", title: "Plans", people: [], bots: [] });
    world.token = "t2";
    world.refuseFirstUpload = true;
    await uploadFile("/api/w/you/app-data/files/upload", file());
    expect(sessionReads()).toBe(2);
    expect(world.calls.filter((call) => call.address.includes("/upload")).map((call) => call.token)).toEqual(["t1", "t2"]);
  });
});
