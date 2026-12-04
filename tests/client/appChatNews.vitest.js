import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { streamsOpened } from "./fakeEvents.js";

// An app's chat news (D-147): the frame's unread dot and the open chat both hear which chats' messages changed, on the
// home's event stream. Each opened a stream of its own, so an app with its chat open held two streams to the server
// for the same news; they now share one a page, closed once neither follows it. The browser's EventSource is a stand-in.
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ homePath: (path) => `/api/w/casa${path}` }));
const { followChatNews } = await import("../../src/components/apps/appBotChat.js");

const streams = [];
class Stream {
  constructor(path) {
    Object.assign(this, { path, listeners: {}, closed: false });
    streams.push(this);
  }
  addEventListener(name, listener) {
    (this.listeners[name] ||= []).push(listener);
  }
  removeEventListener(name, listener) {
    this.listeners[name] = (this.listeners[name] || []).filter((each) => each !== listener);
  }
  close() {
    this.closed = true;
  }
  tell(chatId) {
    for (const listener of this.listeners.messages || []) listener({ data: JSON.stringify({ chatId }) });
  }
}

describe("an app's chat news", () => {
  beforeEach(() => {
    streams.length = 0;
    vi.stubGlobal("EventSource", Stream);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("comes on one stream for the frame and its open chat, each hearing every chat's news", async () => {
    const frame = [];
    const chat = [];
    const stopFrame = followChatNews((chatId) => frame.push(chatId));
    const stopChat = followChatNews((chatId) => chat.push(chatId));
    await streamsOpened();
    expect(streams.map((stream) => stream.path)).toEqual(["/api/w/casa/bot-events"]);
    streams[0].tell(36);
    expect([frame, chat]).toEqual([["36"], ["36"]]);
    stopChat();
    streams[0].tell(37);
    expect([frame, chat, streams[0].closed]).toEqual([["36", "37"], ["36"], false]);
    stopFrame();
    expect(streams[0].closed).toBe(true);
  });

  it("opens a new stream for a follower after the last one stopped, and a stop said twice stops only its own", async () => {
    const stop = followChatNews(() => {});
    await streamsOpened();
    stop();
    const heard = [];
    const again = followChatNews((chatId) => heard.push(chatId));
    await streamsOpened();
    stop();
    expect(streams.map((stream) => stream.closed)).toEqual([true, false]);
    streams[1].tell(5);
    expect(heard).toEqual(["5"]);
    again();
  });
});
