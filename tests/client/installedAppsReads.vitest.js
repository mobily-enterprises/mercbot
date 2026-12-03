import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The search palette offers the home's installed apps, and asks the server for those alone (GET /plugins?installed=1),
// not the whole catalogue, each time it opens (Speed pass, SP-2), beside the home's own apps (GET /apps, the BotApps it
// finds); the composer's @ asks the same (chatComposer.vitest.js, whose stand-in answers only that). The server is a
// stand-in that answers every read.
const calls = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { search: async () => ({}) } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { archived: async () => ({ chats: [] }) } }));
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { default: MercbotSearchPalette } = await import("../../src/components/mercbot/MercbotSearchPalette.vue");

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe("the search palette's apps", () => {
  it("are asked for as the installed ones alone, once as it opens", async () => {
    setCurrentHome("you");
    vi.stubGlobal("fetch", vi.fn(async (url, options = {}) => {
      calls.push(`${options.method || "GET"} ${url}`);
      return new Response(JSON.stringify({ plugins: [], apps: [], pins: [] }), { headers: { "content-type": "application/json" } });
    }));
    const palette = bareMount(MercbotSearchPalette, { chats: [], modelValue: true });
    await vi.waitFor(() => expect(calls).toEqual(["GET /api/w/you/plugins?installed=1", "GET /api/w/you/apps"]));
    palette.unmount();
  });
});
