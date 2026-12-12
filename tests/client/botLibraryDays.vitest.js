import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { promiseSteps } from "./settle.js";

// A bot card's Library groups what the bot made (useBotLibrary.js libraryGroups): what's pinned first, all of it however
// much, then one group a day ("Today", "Yesterday", then the day itself), each showing its first 5 as the server listed
// them (newest first) with how many more there are, until its Show more shows them all. The Library's route is a
// stand-in answering `items`; the clock is the test's, at noon on Thursday 5 November 2026 in this run's UTC.
const route = vi.hoisted(() => ({ items: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { library: async () => ({ items: route.items }) } }));
const { useBotLibrary } = await import("../../src/components/mercbot/useBotLibrary.js");

afterEach(() => vi.useRealTimers());

/** `count` pages made on `day` (ISO date), newest first, the first at 11:59 and each a minute before the one before. */
const made = (prefix, day, count, extra = {}) => Array.from({ length: count }, (_, at) => ({
  id: `${prefix}${at + 1}`, kind: "page", name: `${prefix}${at + 1}`, pinned: false, createdAt: `${day}T11:${String(59 - at).padStart(2, "0")}:00.000Z`, ...extra
}));

/** The Library of bot 7, open on its tab, with 6 pinned pages, 7 made today, 2 yesterday and 1 on Tuesday. */
async function library() {
  vi.useFakeTimers({ now: new Date("2026-11-05T12:00:00.000Z"), toFake: ["Date"] });
  route.items = [...made("pin", "2026-10-01", 6, { pinned: true }), ...made("today", "2026-11-05", 7), ...made("yesterday", "2026-11-04", 2), ...made("tuesday", "2026-11-03", 1)];
  const card = useBotLibrary({ bot: () => ({ id: "7" }), tab: ref("library"), activity: () => null, onFailure: () => {}, onMessages: () => {} });
  await promiseSteps();
  const shape = () => card.libraryGroups.value.map((group) => [group.label, group.shown.length, group.more]);
  return { card, shape };
}

describe("a bot's Library", () => {
  it("shows what's pinned first, then a group a day, each day's newest 5 and how many more", async () => {
    const { shape } = await library();
    expect(shape()).toEqual([["Pinned", 6, 0], ["Today", 5, 2], ["Yesterday", 2, 0], ["Tue, Nov 3", 1, 0]]);
  });

  it("shows the first 5 of a day as the server listed them", async () => {
    const { card } = await library();
    expect(card.libraryGroups.value[1].shown.map((item) => item.id)).toEqual(["today1", "today2", "today3", "today4", "today5"]);
  });

  it("shows every one of a day once its Show more is pressed", async () => {
    const { card, shape } = await library();
    card.expandedDays.value = new Set(["Today"]);
    expect(shape()).toEqual([["Pinned", 6, 0], ["Today", 7, 0], ["Yesterday", 2, 0], ["Tue, Nov 3", 1, 0]]);
  });
});
