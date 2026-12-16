import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { sendToFolder } from "../../src/components/mercbot/filesApi.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useComposerFiles } from "../../src/components/mercbot/useComposerFiles.js";

// A file attached in a chat is kept in the chat's folder (D-112 R6), through the chat's first bot when it has one. A
// file a copy built on Mercbot won't keep (D-90): the upload route's refusal reaches the chat's attachments and the
// file browser as an error in the server's own words ("This file can't be used."), with its code, and the chat
// doesn't attach the file. The routes are stand-ins.

const REFUSED = Object.freeze({ error: "This file can't be used.", code: "media_blocked" });

/**
 * The session route and the upload route, the upload answering `status` with `body`: through fetch, and through
 * XMLHttpRequest, which a chat's attachments go up with to tell how much has gone (uploadFile.js).
 */
function answering(status, body) {
  const calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET" });
    if (String(url).split("?")[0].endsWith("/upload")) return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ csrfToken: "token" }), { status: 200, headers: { "content-type": "application/json" } });
  }));
  vi.stubGlobal("XMLHttpRequest", class {
    upload = {};
    open(method, url) {
      Object.assign(this, { method, url });
    }
    setRequestHeader() {}
    send() {
      calls.push({ url: this.url, method: this.method });
      Object.assign(this, { status, responseText: JSON.stringify(body) });
      this.onload();
    }
  });
  return calls;
}

describe("a refused upload", () => {
  it("throws the server's sentence and code, as the file browser shows it", async () => {
    setCurrentHome("home");
    const calls = answering(422, REFUSED);
    const failure = await sendToFolder("4", new File(["x"], "cat.png", { type: "image/png" }), "/files/bot/Pictures").catch((error) => error);
    expect([failure.message, failure.status, failure.code]).toEqual(["This file can't be used.", 422, "media_blocked"]);
    expect(calls.at(-1)).toEqual({ url: "/api/w/home/files/upload?folder=%2Ffiles%2Fbot%2FPictures&bot=4", method: "POST" });
  });

  it("throws the server's sentence and code when the file can't be checked right now", async () => {
    setCurrentHome("home");
    answering(503, { error: "This file can't be checked right now. Try again in a few minutes.", code: "media_check_unavailable" });
    const failure = await sendToFolder("4", new File(["x"], "cat.png")).catch((error) => error);
    expect([failure.message, failure.status, failure.code]).toEqual([
      "This file can't be checked right now. Try again in a few minutes.",
      503,
      "media_check_unavailable"
    ]);
  });

  it("isn't attached in the chat, which reports the server's sentence", async () => {
    setCurrentHome("home");
    answering(422, REFUSED);
    const attachments = ref([]);
    const failures = [];
    const chat = { id: "9", bots: [{ botId: "4" }] };
    const { addFileList } = useComposerFiles({ attachments, chat: () => chat, focusComposer: () => {}, onFailure: (error) => failures.push(error.message) });
    await addFileList([new File(["x"], "cat.png", { type: "image/png" })]);
    expect(failures).toEqual(["This file can't be used."]);
    expect(attachments.value).toEqual([]);
  });
});

describe("a file attached in a chat", () => {
  /** Attaches cat.png in `chat`, the upload answering where it kept it. */
  async function attach(chat) {
    setCurrentHome("home");
    const calls = answering(200, { path: "/files/chat/Uploads/cat.png" });
    const attachments = ref([]);
    const { addFileList } = useComposerFiles({ attachments, chat: () => chat, focusComposer: () => {}, onFailure: (error) => { throw error; } });
    await addFileList([new File(["x"], "cat.png", { type: "image/png" })]);
    return { uploads: calls.filter((call) => call.url.includes("/upload")).map((call) => call.url), attachments: attachments.value };
  }

  it("goes into the chat's folder, through the chat's first bot", async () => {
    const { uploads, attachments } = await attach({ id: "9", bots: [{ botId: "4" }, { botId: "5" }] });
    expect(uploads).toEqual(["/api/w/home/files/upload?folder=%2Ffiles%2Fchat%2FUploads&chat=9&bot=4"]);
    expect(attachments.map((entry) => entry.path)).toEqual(["/files/chat/Uploads/cat.png"]);
  });

  it("goes into the chat's folder alone in a chat with no bots", async () => {
    expect((await attach({ id: "9", bots: [] })).uploads).toEqual(["/api/w/home/files/upload?folder=%2Ffiles%2Fchat%2FUploads&chat=9"]);
  });
});
