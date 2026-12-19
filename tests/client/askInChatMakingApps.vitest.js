import { describe, expect, it, vi } from "vitest";

// Create an app's chat (D-235, the owner, 19 Dec 2026): the person's Making apps chat with the Builder when it's the
// home's main bot too (POST …/bots/:botId/making-apps), else their chat with it (…/direct), opened on the home's chat page
// with the start of a request ready to finish.
const opened = vi.hoisted(() => ({ requests: [], pushes: [], drafts: [] }));
vi.mock("@/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    direct: async (botId) => (opened.requests.push(["direct", botId]), { chat: { id: "41" } }),
    makingApps: async (botId) => (opened.requests.push(["makingApps", botId]), { chat: { id: "42" } })
  }
}));
vi.mock("@/components/mercbot/homeApi.js", () => ({ currentHome: () => "home" }));
vi.mock("@/components/mercbot/sendFromOutside.js", () => ({ sendFromOutside: () => {} }));
vi.mock("@/components/mercbot/useDrafts.js", () => ({ saveDraft: () => {}, startDraft: (chatId, line) => opened.drafts.push([chatId, line]) }));
vi.mock("../../src/components/apps/appEmbed.js", () => ({ embedMode: () => ({ mode: "" }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApps: () => ({ hide: () => {} }) }));
const { askInChat } = await import("../../src/components/apps/askInChat.js");
const router = { push: async (to) => opened.pushes.push(to) };

describe("Create an app's chat", () => {
  it("is the person's Making apps chat with a Builder that is the home's main bot", async () => {
    Object.assign(opened, { requests: [], pushes: [], drafts: [] });
    await askInChat(router, { chat: "/w/home/", botId: "3", line: "I'd like an app for ", keep: true, makingApps: true });
    expect([opened.requests, opened.drafts, opened.pushes]).toEqual([
      [["makingApps", "3"]], [["42", "I'd like an app for "]], [{ path: "/w/home/", query: { chat: "42" } }]
    ]);
  });

  it("is the person's own chat with a Builder of its own", async () => {
    Object.assign(opened, { requests: [], pushes: [], drafts: [] });
    await askInChat(router, { chat: "/w/home/", botId: "3", line: "I'd like an app for ", keep: true });
    expect([opened.requests, opened.drafts, opened.pushes]).toEqual([
      [["direct", "3"]], [["41", "I'd like an app for "]], [{ path: "/w/home/", query: { chat: "41" } }]
    ]);
  });
});
