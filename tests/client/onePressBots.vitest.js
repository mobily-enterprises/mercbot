import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A bot's Resume (D-108) and a routine's switch on its card pressed twice while the first request runs are sent once.
// Resume is asked from a direct chat's banner or from the bot's card: either way the bot is resumed once, and both
// show Resuming…, pending (v-pending, never `disabled`), until the answer; once it failed, it can be pressed again. The
// routes are stand-ins whose answers each test releases.
const sent = vi.hoisted(() => ({ posts: [], switches: [] }));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({
  homeRoutes: () => ({
    request: async () => ({}),
    patch: async () => ({}),
    remove: async () => ({}),
    post: (path) => new Promise((resolve, reject) => sent.posts.push({ path, resolve, reject }))
  })
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    routinesIn: async () => ({ routines: [{ id: "r1", name: "Morning news", enabled: true, canResume: true }] }),
    switchRoutine: (id, enabled) => new Promise((resolve, reject) => sent.switches.push({ id, enabled, resolve, reject }))
  }
}));
const { botsApi, resumingBots } = await import("../../src/components/mercbot/botsApi.js");
const { default: MercbotArchivedBotBanner } = await import("../../src/components/mercbot/MercbotArchivedBotBanner.vue");
const { default: MercbotBotArchive } = await import("../../src/components/mercbot/MercbotBotArchive.vue");
const { useBotRoutines } = await import("../../src/components/mercbot/useBotRoutines.js");

afterEach(() => {
  sent.posts = [];
  sent.switches = [];
  resumingBots.clear();
});

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
async function rendered(component, props) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ");
}
const LEDGER = { id: "3", name: "Ledger", archivedAt: "2026-11-21T10:00:00.000Z", archivedBy: "Kim", canArchive: true };

describe("a bot's Resume pressed twice", () => {
  it("resumes it once, Resuming… meanwhile, and can be asked again once it failed", async () => {
    const first = botsApi.unarchiveBot("3");
    const second = botsApi.unarchiveBot("3");
    expect([sent.posts.map((post) => post.path), [...resumingBots]]).toEqual([["/bots/3/unarchive"], ["3"]]);
    sent.posts[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await expect(first).rejects.toThrow("down");
    await expect(second).rejects.toThrow("down");
    expect([...resumingBots]).toEqual([]);
    botsApi.unarchiveBot("3").catch(() => {});
    expect(sent.posts.length).toBe(2);
  });

  it("says Resuming… on the direct chat's banner and on the bot's card while it's resumed", async () => {
    resumingBots.add("3");
    expect(await rendered(MercbotArchivedBotBanner, { bot: LEDGER, homeName: "Casa" })).toContain(" Resuming… ");
    expect(await rendered(MercbotBotArchive, { bot: LEDGER })).toContain(" Resuming Ledger… ");
    resumingBots.clear();
    expect(await rendered(MercbotBotArchive, { bot: LEDGER })).toContain(" Resume Ledger ");
  });
});

describe("a routine's switch on a bot's card pressed twice", () => {
  it("switches it once, and can be switched again once the answer came", async () => {
    const { ref } = await import("vue");
    const card = useBotRoutines({
      bot: () => ({ id: "7" }), chat: () => ({ id: "9" }), tab: ref("details"), news: () => null, onEdit: () => {}, onFailure: () => {}, onNotify: () => {}
    });
    await settled();
    const routine = card.routines.value[0];
    card.toggleRoutine(routine);
    card.toggleRoutine(card.routines.value[0]);
    expect(sent.switches.map((entry) => [entry.id, entry.enabled])).toEqual([["r1", false]]);
    expect([...card.switchingRoutines.value]).toEqual(["r1"]);
    sent.switches[0].resolve({ routine: { ...routine, enabled: false } });
    await settled();
    expect([...card.switchingRoutines.value]).toEqual([]);
    card.toggleRoutine(card.routines.value[0]);
    expect(sent.switches.map((entry) => [entry.id, entry.enabled])).toEqual([["r1", false], ["r1", true]]);
  });
});
