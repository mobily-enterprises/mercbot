import { effectScope, isRef, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Ask Builder (D-41) opens the app's own chat with the Builder, which the server makes the first time anyone asks
// (POST …/apps/:slug/chat), with the line about the app waiting in its composer; a view's Ask opens the person's direct
// chat with the view's bot the same way. Either brings the chat to the front: the app on show goes back to the bar.
// Explore the differences (D-162) asks with a complete request, which the shell sends as the chat opens.
const asked = vi.hoisted(() => ({ calls: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    appChat: async (slug) => {
      asked.calls.push(["appChat", slug]);
      return { chat: { id: "31", kind: "public", appId: "4", title: "Bookings" } };
    },
    direct: async (botId) => {
      asked.calls.push(["direct", botId]);
      return { chat: { id: "12", kind: "private", directBotId: botId } };
    }
  }
}));
const { askBuilder, askInChat, builderLine } = await import("../../src/components/apps/askInChat.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { useOpenApps } = await import("../../src/components/apps/useOpenApps.js");
const { useSendFromOutside } = await import("../../src/components/mercbot/sendFromOutside.js");

let stored;
beforeEach(() => {
  asked.calls = [];
  stored = new Map();
  vi.stubGlobal("window", {
    localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) },
    addEventListener: () => {},
    removeEventListener: () => {}
  });
});
const scopes = [];
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop();
  vi.useRealTimers();
});

/** The shell's sending of a message left from outside, at a chat's address with that chat open (its id, or a ref the test moves): what it sent. */
function shellAt(at) {
  const address = isRef(at) ? at : ref(at);
  const sent = [];
  const scope = effectScope();
  scopes.push(scope);
  scope.run(() => useSendFromOutside({ currentChatId: () => address.value, addressedChatId: () => address.value, send: (payload) => sent.push(payload) }));
  return sent;
}

const routerOf = () => {
  const pushed = [];
  return { pushed, router: { push: async (to) => pushed.push(to) } };
};
const drafts = () => JSON.parse(stored.get("mercbot.chatDrafts") || "{}");

describe("asking about an app or a view", () => {
  it("Ask the Builder opens the app's chat with the line drafted in it", async () => {
    const { pushed, router } = routerOf();
    await askBuilder(router, { chat: "/w/rossi", appSlug: "bookings", line: "About the app \"Bookings\" (bookings): " });
    expect(asked.calls).toEqual([["appChat", "bookings"]]);
    expect(drafts()).toEqual({ 31: "About the app \"Bookings\" (bookings): " });
    expect(pushed).toEqual([{ path: "/w/rossi", query: { chat: "31" } }]);
  });

  it("a view's Ask opens the person's direct chat with the view's bot, with its line", async () => {
    const { pushed, router } = routerOf();
    await askInChat(router, { chat: "/w/rossi", botId: "7", line: "About the view \"Rota\" (rota): " });
    expect(asked.calls).toEqual([["direct", "7"]]);
    expect(drafts()).toEqual({ 12: "About the view \"Rota\" (rota): " });
    expect(pushed).toEqual([{ path: "/w/rossi", query: { chat: "12" } }]);
  });

  it("Ask the Builder from an app on show puts the app back in the bar, so the chat is in front", async () => {
    setCurrentHome("rossi");
    const openApps = useOpenApps("rossi");
    openApps.open({ slug: "bookings", name: "Bookings" });
    const { router } = routerOf();
    await askBuilder(router, { chat: "/w/rossi", appSlug: "bookings", line: "About the app \"Bookings\", its Calendar screen: " });
    expect([openApps.state.active, openApps.state.apps.map((app) => app.slug)]).toEqual(["", ["bookings"]]);
  });
});

describe("asking with a complete request", () => {
  it("sends it in the app's chat as the chat opens, once, leaving no draft", async () => {
    const { pushed, router } = routerOf();
    await askBuilder(router, { chat: "/w/rossi", appSlug: "bookings", line: "Compare this app with its template.", send: true });
    const sent = shellAt("31");
    const openedAgain = shellAt("31");
    expect(pushed).toEqual([{ path: "/w/rossi", query: { chat: "31" } }]);
    expect(sent).toEqual([{ text: "Compare this app with its template.", quotes: [], attachments: [], replyTo: null }]);
    expect(openedAgain).toEqual([]);
    expect(drafts()).toEqual({});
  });

  it("isn't sent once the person goes to another chat before it opens", async () => {
    const { router } = routerOf();
    const address = ref("5");
    const sent = shellAt(address);
    await askBuilder(router, { chat: "/w/rossi", appSlug: "bookings", line: "Compare this app with its template.", send: true });
    address.value = "8";
    await nextTick();
    address.value = "31";
    await nextTick();
    expect(sent).toEqual([]);
  });

  it("isn't sent in a chat that opens more than a minute later", async () => {
    vi.useFakeTimers();
    const { router } = routerOf();
    await askBuilder(router, { chat: "/w/rossi", appSlug: "bookings", line: "Compare this app with its template.", send: true });
    vi.advanceTimersByTime(60_001);
    expect(shellAt("31")).toEqual([]);
  });
});

// Creating an app (D-235): Talk to the Builder, or BotApp Center's Create an app, opens the person's direct chat with
// the Builder with the start of a request ready to finish, never an empty box; a message they'd begun there stays.
describe("starting an app with the Builder", () => {
  it("opens the Builder's direct chat with the start of a request in its box", async () => {
    const { pushed, router } = routerOf();
    await askInChat(router, { chat: "/w/rossi", botId: "3", line: "I'd like an app for ", keep: true });
    expect(drafts()).toEqual({ 12: "I'd like an app for " });
    expect(pushed).toEqual([{ path: "/w/rossi", query: { chat: "12" } }]);
  });

  it("keeps a message the person had begun in that chat", async () => {
    stored.set("mercbot.chatDrafts", JSON.stringify({ 12: "Can you make me a rota" }));
    const { router } = routerOf();
    await askInChat(router, { chat: "/w/rossi", botId: "3", line: "I'd like an app for ", keep: true });
    expect(drafts()).toEqual({ 12: "Can you make me a rota" });
  });
});

// Ask Builder's first line says where, in the person's words (UX pass): the app's and the screen's names and the part's
// own, never the app's address, a screen's key or a part's place in the screen.
describe("Ask the Builder's first line", () => {
  it("names the app and the screen as the person sees them", () => {
    expect(builderLine({ app: "Contacts", screen: "People" })).toBe('About the app "Contacts", its People screen: ');
  });

  it("names a pointed-at part by its kind and label", () => {
    expect(builderLine({ app: "Contacts", screen: "People", part: { type: "table", label: "Everyone", path: "content/2" } }))
      .toBe('About the app "Contacts", the table "Everyone" on its People screen: ');
  });

  it("carries what the details panel asks about", () => {
    expect(builderLine({ app: "Contacts", screen: "People", about: 'script "tidy" (Tidies names): ' })).toBe('About the app "Contacts", script "tidy" (Tidies names): ');
  });
});
