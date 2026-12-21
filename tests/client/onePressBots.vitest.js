import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { nextTurn } from "./settle.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A bot's Resume (D-108) and a routine's switch on its card pressed twice while the first request runs are sent once.
// Resume is asked from a direct chat's banner or from the bot's card: either way the bot is resumed once, and both
// show Resuming…, pending (v-pending, never `disabled`), until the answer; once it failed, it can be pressed again. The
// routes are stand-ins whose answers each test releases. A routine's row is the shared one (MercbotRecurringTaskRow.vue).
const sent = vi.hoisted(() => ({ posts: [], switches: [] }));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({
  homeRoutes: () => ({
    request: async () => ({}),
    patch: async () => ({}),
    remove: async () => ({}),
    post: (path) => new Promise((resolve, reject) => sent.posts.push({ path, resolve, reject }))
  })
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    switchRoutine: (id, enabled) => new Promise((resolve, reject) => sent.switches.push({ id, enabled, resolve, reject }))
  }
}));
const { botsApi, resumingBots } = await import("../../src/components/mercbot/botsApi.js");
const { default: MercbotArchivedBotBanner } = await import("../../src/components/mercbot/MercbotArchivedBotBanner.vue");
const { default: MercbotBotArchive } = await import("../../src/components/mercbot/MercbotBotArchive.vue");
const { routineTask } = await import("../../src/components/mercbot/recurringTaskActions.js");
const { default: MercbotRecurringTaskRow } = await import("../../src/components/mercbot/MercbotRecurringTaskRow.vue");

afterEach(() => {
  sent.posts = [];
  sent.switches = [];
  resumingBots.clear();
});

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
    const routine = { id: "r1", name: "Morning news", schedule: "Every day at 7:00", enabled: true, chatId: "9", canResume: true };
    const changed = [];
    const { setup: row } = await renderedWithPresses(MercbotRecurringTaskRow, {
      task: routineTask(routine, { id: "7", name: "Chef" }), onChanged: (task) => changed.push(task)
    });
    row.toggle();
    row.toggle();
    expect(sent.switches.map((entry) => [entry.id, entry.enabled])).toEqual([["r1", false]]);
    expect(row.busy).toBe(true);
    sent.switches[0].resolve({ routine: { ...routine, enabled: false } });
    await nextTurn();
    expect(row.busy).toBe(false);
    row.toggle(changed[0]);
    expect(sent.switches.map((entry) => [entry.id, entry.enabled])).toEqual([["r1", false], ["r1", true]]);
  });
});
