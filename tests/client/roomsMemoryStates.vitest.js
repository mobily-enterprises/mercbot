import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// A bot's Rooms memory on its card (MercbotRoomsMemorySection.vue, D-113, D-119), read as useRoomsMemory.js reads it
// while the Details tab is open: a read that failed says so with Try again, which reads it again; a memory shows folded,
// with Show all, and opened, with Show less. The bots' routes are stand-ins counting the reads.
const routes = vi.hoisted(() => ({ reads: 0, fail: false, memory: null }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    roomsMemory: async () => {
      routes.reads += 1;
      if (routes.fail) throw Object.assign(new TypeError("Failed to fetch"), { status: 0 });
      return { roomsMemory: routes.memory };
    },
    commonKnowledgeCount: async () => ({ count: 3, more: false })
  }
}));
const { default: MercbotRoomsMemorySection } = await import("../../src/components/mercbot/MercbotRoomsMemorySection.vue");

const MEMORY = { text: "Ben is vegetarian. Dinner is at 7.", madeAt: "2026-11-22T14:05:00.000Z" };
beforeEach(() => Object.assign(routes, { reads: 0, fail: false, memory: MEMORY }));

/** Chef's card's Rooms memory once its read has answered and `drive` has done its part: its HTML and state. */
async function section(drive) {
  const failures = [];
  const shown = await rendered(MercbotRoomsMemorySection, { bot: { id: "7", name: "Chef" }, tab: "details", onFailure: (error) => failures.push(error) }, async (setup) => {
    await vi.waitFor(() => expect(setup.loaded || setup.loadFailed).toBe(true));
    await drive?.(setup);
  });
  return { ...shown, failures };
}

/** The memory's fold button: its words and whether it says it's open; and whether the box is opened. */
const fold = (html) => {
  const button = /<button[^>]*aria-expanded="(true|false)"[^>]*>([^<]*)<\/button>/u.exec(html);
  return [button?.[2].trim(), button?.[1], /mb-memory__box--open/u.test(html)];
};

describe("a bot's Rooms memory on its card", () => {
  it("says it couldn't be loaded, with Try again, when its read failed", async () => {
    routes.fail = true;
    const { html, failures } = await section();
    expect(wordsIn(html, /role="alert"/u)).toEqual(["Chef's rooms memory couldn't be loaded. Try again"]);
    expect([failures.length, html.includes("data-memory")]).toEqual([1, false]);
  });

  it("reads it again on Try again, and shows it", async () => {
    routes.fail = true;
    const { html } = await section(async (setup) => {
      routes.fail = false;
      await setup.load();
    });
    expect([routes.reads, wordsIn(html, /role="alert"/u), wordsIn(html, /class="mb-memory__text /u)]).toEqual([2, [], ["Ben is vegetarian. Dinner is at 7."]]);
  });

  it("shows a memory folded, with Show all", async () => {
    const { html } = await section();
    expect(fold(html)).toEqual(["Show all", "false", false]);
  });

  it("shows a memory opened, with Show less, while it is open", async () => {
    const { html } = await section((setup) => { setup.expanded = true; });
    expect(fold(html)).toEqual(["Show less", "true", true]);
  });

  it("offers no Show all when it remembers nothing yet", async () => {
    routes.memory = null;
    const { html } = await section();
    expect([fold(html)[0], wordsIn(html, /class="mb-memory__sentence"/u)]).toEqual([undefined, ["Nothing yet. It remembers public rooms only, never private chats."]]);
  });
});
