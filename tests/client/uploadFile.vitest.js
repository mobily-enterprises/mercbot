import { afterEach, describe, expect, it, vi } from "vitest";

// Inside a phone app the page's own requests carry the app's headers (http-runtime's appRequestHeaders, a stand-in
// here: none on the web, the token inside an app, and, as JSKIT's since 0.2.170, only for the address it's asked for,
// which it needs) and renew the token once after a 401 (refreshAppCredentials).
const app = vi.hoisted(() => ({ tokens: [], refreshed: 0, asked: [] }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({
  ...(await importOriginal()),
  appRequestHeaders: async (url) => {
    if (!url) throw new TypeError("appRequestHeaders requires the request's address.");
    app.asked.push(url);
    return app.tokens.length ? { "x-jskit-client": "app", authorization: `Bearer ${app.tokens[0]}` } : {};
  },
  refreshAppCredentials: async () => {
    if (app.tokens.length < 2) return false;
    app.tokens.shift();
    app.refreshed += 1;
    return true;
  }
}));
const { uploadFile } = await import("../../src/components/apps/uploadFile.js");
const { saidByServer } = await import("../../src/components/mercbot/accountApi.js");
import { nextTurn } from "./settle.js";

// A file going up (a record's file field, a public form's): sent as a form with the session's CSRF token, through
// XMLHttpRequest, which tells how much has gone (fetch can't), so the field shows its percentage.
class FakeUpload {
  static last = null;
  static answer = { status: 200, text: JSON.stringify({ record: { id: "7" } }) };
  static lost = false;
  static held = false;
  constructor() {
    this.upload = {};
    this.headers = {};
    FakeUpload.last = this;
  }
  open(method, address) {
    Object.assign(this, { method, address });
  }
  setRequestHeader(name, value) {
    this.headers[name] = value;
  }
  abort() {
    this.onabort();
  }
  send(body) {
    this.body = body;
    if (FakeUpload.lost) return this.onerror();
    // One the test stops itself, never answered.
    if (FakeUpload.held) return undefined;
    for (const loaded of [250, 1000]) this.upload.onprogress({ lengthComputable: true, loaded, total: 1000 });
    Object.assign(this, { status: FakeUpload.answer.status, responseText: FakeUpload.answer.text });
    this.onload();
  }
}

const file = new File(["hello"], "book.txt", { type: "text/plain" });
function stubBrowser() {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ csrfToken: "t0ken" }), { headers: { "content-type": "application/json" } })));
  vi.stubGlobal("XMLHttpRequest", FakeUpload);
}
afterEach(() => {
  app.tokens = [];
  app.refreshed = 0;
  app.asked = [];
  FakeUpload.answer = { status: 200, text: JSON.stringify({ record: { id: "7" } }) };
  FakeUpload.lost = false;
  FakeUpload.held = false;
  FakeUpload.last = null;
});

describe("a file going up from a phone app", () => {
  it("carries the app's token instead of the cookie, renewed once when the server says it ran out", async () => {
    stubBrowser();
    app.tokens = ["old", "new"];
    const sent = [];
    const send = FakeUpload.prototype.send;
    FakeUpload.prototype.send = function sendOnce(body) {
      sent.push({ withCredentials: this.withCredentials, client: this.headers["x-jskit-client"], authorization: this.headers.authorization });
      FakeUpload.answer = sent.length === 1 ? { status: 401, text: JSON.stringify({ error: "Sign in again." }) } : { status: 200, text: "{}" };
      return send.call(this, body);
    };
    try {
      await uploadFile("/api/w/home/app-data/files", file);
    } finally {
      FakeUpload.prototype.send = send;
    }
    expect([sent, app.refreshed]).toEqual([[
      { withCredentials: false, client: "app", authorization: "Bearer old" },
      { withCredentials: false, client: "app", authorization: "Bearer new" }
    ], 1]);
  });

  it("asks the app's headers for the upload's own address, each time it sends", async () => {
    stubBrowser();
    app.tokens = ["old", "new"];
    FakeUpload.answer = { status: 401, text: JSON.stringify({ error: "Sign in again." }) };
    await expect(uploadFile("/api/w/home/app-data/files", file)).rejects.toMatchObject({ message: "Sign in again.", status: 401 });
    expect(app.asked).toEqual(["/api/w/home/app-data/files", "/api/w/home/app-data/files"]);
  });
});

describe("a file going up", () => {
  it("tells how much has gone, in percent, and answers the server's reply", async () => {
    stubBrowser();
    const heard = [];
    const reply = await uploadFile("/api/w/home/app-data/files", file, { onProgress: (percent) => heard.push(percent) });
    expect(heard).toEqual([25, 100]);
    expect(reply).toEqual({ record: { id: "7" } });
    const sent = FakeUpload.last;
    expect([sent.method, sent.address, sent.withCredentials, sent.headers["csrf-token"]]).toEqual(["POST", "/api/w/home/app-data/files", true, "t0ken"]);
    expect(sent.body.get("file").name).toBe("book.txt");
  });

  it("is refused in the server's own words, with its code", async () => {
    stubBrowser();
    const refusal = { error: "That file is too big to add; the limit is 25 MB.", code: "apps_file_too_big" };
    FakeUpload.answer = { status: 413, text: JSON.stringify(refusal) };
    await expect(uploadFile("/x", file)).rejects.toMatchObject({ message: refusal.error, status: 413, code: "apps_file_too_big", data: refusal });
  });

  it("stopped for its size on the way, with no words of the server's, says the caller's words for it", async () => {
    stubBrowser();
    FakeUpload.answer = { status: 413, text: "" };
    await expect(uploadFile("/x", file, { tooBig: "Too big (10 MB at most)." })).rejects.toMatchObject({ message: "Too big (10 MB at most).", status: 413 });
  });

  it("stopped for its size on the way by a page of the proxy's, with no words of the caller's, says it's too big", async () => {
    stubBrowser();
    FakeUpload.answer = { status: 413, text: "<html>Request Entity Too Large</html>" };
    await expect(uploadFile("/x", file)).rejects.toMatchObject({ message: "That file is too big to add.", status: 413, data: {} });
  });

  it("with the connection lost, says so in plain words", async () => {
    stubBrowser();
    FakeUpload.lost = true;
    await expect(uploadFile("/x", file)).rejects.toThrow("That file didn't upload: the connection was lost. Check it and try again.");
  });

  it("with the connection lost, has no answer's status, so the screen's words say Mercbot couldn't be reached", async () => {
    stubBrowser();
    FakeUpload.lost = true;
    const failure = await uploadFile("/x", file).catch((error) => error);
    expect([failure.status, saidByServer(failure, "That file didn't upload.")])
      .toEqual([0, "That file didn't upload. Couldn't reach Mercbot. Check your connection and try again."]);
  });

  it("failing on Mercbot's side, keeps the answer's reference, so the screen's words name it", async () => {
    stubBrowser();
    FakeUpload.answer = { status: 500, text: JSON.stringify({ error: "Internal server error.", code: "internal_error", details: { ref: "A7K2" } }) };
    const failure = await uploadFile("/x", file).catch((error) => error);
    expect([failure.details, saidByServer(failure, "That file didn't upload.")])
      .toEqual([{ ref: "A7K2" }, "That file didn't upload. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2."]);
  });
});

// Cancel (the person, 28 Nov): a file going up stops when its signal says so, in words of its own.
describe("a file going up, cancelled", () => {
  it("stops, and says it was cancelled", async () => {
    stubBrowser();
    FakeUpload.held = true;
    const stop = new AbortController();
    const going = uploadFile("/x", file, { signal: stop.signal });
    await nextTurn();
    stop.abort();
    await expect(going).rejects.toMatchObject({ message: "Cancelled.", cancelled: true });
  });

  it("never starts when it was cancelled before", async () => {
    stubBrowser();
    const stop = new AbortController();
    stop.abort();
    await expect(uploadFile("/x", file, { signal: stop.signal })).rejects.toMatchObject({ message: "Cancelled.", cancelled: true });
    expect(FakeUpload.last).toBe(null);
  });
});
