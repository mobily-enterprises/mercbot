import { effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computerApi, computerKey, screenshotUrl, useComputerStream } from "../../src/components/mercbot/computerApi.js";
import { openOnComputer } from "../../src/components/mercbot/filesApi.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { streamsOpened } from "./fakeEvents.js";

// A computer's live stream follows which chat's computer is shown, not the value naming it (the person, 1 Dec: the
// "Your turn" card's screen went black for a second or two each time the chat changed, as the timeline handed it a
// fresh copy and the stream and screen started over). A chat has one computer (D-197), named by the chat's id, and
// every request about it goes to that chat's computer. The routes are a stand-in that records each call.
const calls = vi.hoisted(() => []);
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      calls.push([options.method || "GET", url, options.body]);
      return {};
    }
  })
}));
const opened = [];
beforeEach(() => {
  setCurrentHome("rossi");
  calls.length = 0;
  opened.length = 0;
  vi.stubGlobal("EventSource", class {
    constructor(url) { this.url = url; opened.push(this); }
    addEventListener() {}
    removeEventListener() {}
    close() { this.closed = true; }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a computer's live stream", () => {
  it("stays open for the same chat named again, and starts over for another chat", async () => {
    const chatId = ref("12");
    const scope = effectScope();
    scope.run(() => useComputerStream(chatId, ref(true)));
    chatId.value = 12;
    await nextTick();
    await streamsOpened();
    expect(opened.map((source) => [source.url, Boolean(source.closed)])).toEqual([["/api/w/rossi/chats/12/computer/stream", false]]);
    chatId.value = "13";
    await nextTick();
    await streamsOpened();
    expect(opened.map((source) => [source.url, Boolean(source.closed)])).toEqual([
      ["/api/w/rossi/chats/12/computer/stream", true],
      ["/api/w/rossi/chats/13/computer/stream", false]
    ]);
    scope.stop();
  });

  it("names a computer by its chat", () => {
    expect(computerKey(12)).toBe(computerKey("12"));
    expect(computerKey("12")).not.toBe(computerKey("13"));
    expect(computerKey(null)).toBe("");
    expect(computerKey("")).toBe("");
  });
});

describe("a chat's computer's requests", () => {
  it("go to the chat's computer: its status, wake, ticket, reset, take over, hand back, a paste and a file opened on it", async () => {
    await computerApi.status("9");
    for (const step of ["wake", "ticket", "reset", "takeOver", "handBack"]) await computerApi[step]("9");
    await computerApi.paste("9", { text: "Hi 😀" });
    await openOnComputer("9", "/files/chat/report.docx");
    expect(calls).toEqual([
      ["GET", "/api/w/rossi/chats/9/computer", undefined],
      ["POST", "/api/w/rossi/chats/9/computer/wake", {}],
      ["POST", "/api/w/rossi/chats/9/computer/ticket", {}],
      ["POST", "/api/w/rossi/chats/9/computer/reset", {}],
      ["POST", "/api/w/rossi/chats/9/computer/take-over", {}],
      ["POST", "/api/w/rossi/chats/9/computer/hand-back", {}],
      ["POST", "/api/w/rossi/chats/9/computer/paste", { text: "Hi 😀" }],
      ["POST", "/api/w/rossi/chats/9/computer/open", { path: "/files/chat/report.docx" }]
    ]);
  });
});

describe("a screenshot's address", () => {
  it("is on its chat's computer", () => {
    expect(screenshotUrl("9", "shot 1.png")).toBe("/api/w/rossi/chats/9/computer/screenshots/shot%201.png");
  });
});

describe("a computer's live stream named another chat", () => {
  it("starts as asleep, not as the last chat's computer was, until the new one says", async () => {
    const streams = [];
    vi.stubGlobal("EventSource", class {
      constructor(url) { this.url = url; this.heard = {}; streams.push(this); }
      addEventListener(kind, listener) { this.heard[kind] = listener; }
      removeEventListener() {}
      close() { this.closed = true; }
    });
    const chatId = ref("12");
    const scope = effectScope();
    const stream = scope.run(() => useComputerStream(chatId, ref(true)));
    await streamsOpened();
    streams[0].heard.state({ data: JSON.stringify({ state: "awake", url: "/vnc/12", error: "" }) });
    expect([stream.state.value, stream.url.value]).toEqual(["awake", "/vnc/12"]);
    chatId.value = "13";
    await nextTick();
    expect([stream.state.value, stream.url.value, stream.error.value]).toEqual(["asleep", "", ""]);
    await streamsOpened();
    streams[1].heard.state({ data: JSON.stringify({ state: "waking" }) });
    expect([stream.state.value, stream.url.value]).toEqual(["waking", ""]);
    scope.stop();
  });
});
