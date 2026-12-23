import { nextTick, reactive } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// Add bots' A ready-made set (D-105, D-109) when the person moves to another set while one set's bots are still on their
// way: the set shown is the one chosen last, and a late answer for the set left, or its late failure, changes nothing.
// The set's route is a stand-in each test answers by hand, one read at a time.
const reads = vi.hoisted(() => ({ held: new Map() }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: async () => ({ teams: [], templates: [] }) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({}) } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { team: (id) => new Promise((resolve, reject) => { reads.held.set(id, { resolve, reject }); }) }
}));
const { default: MercbotTeamScreen } = await import("../../src/components/mercbot/MercbotTeamScreen.vue");

const setOf = (id, name, bot) => ({
  id, name, description: `${name}'s bots.`,
  bots: [{ slug: bot.toLowerCase(), name: bot, color: "#2E7D32", shape: "storm", tag: "help", description: `${bot} helps.`, inHome: false }]
});
const FAMILY = setOf("family", "Busy family", "Chef");
const SHOP = setOf("shop", "Small shop", "Clerk");

beforeEach(() => reads.held.clear());

/** The screen on the set `team` names, the set moved to `next` while the first set's read is still held. */
async function movedOn(next) {
  const props = reactive({ team: "family" });
  const screen = bareMountChild(MercbotTeamScreen, () => ({ team: props.team, "onUpdate:team": (team) => { props.team = team; } }));
  props.team = next;
  await nextTick();
  return screen;
}

/** What the screen shows of its set: its name and bots, and the failure it says ("" for none). */
const shownSet = (state) => [state.team?.name ?? null, state.team?.bots.map((bot) => bot.name) ?? null, state.teamFailed];

describe("Add bots' sets when the person moves on while a set loads", () => {
  it("shows the set chosen last when the set left answers after it", async () => {
    const { state, unmount } = await movedOn("shop");
    reads.held.get("shop").resolve(SHOP);
    await promiseSteps();
    reads.held.get("family").resolve(FAMILY);
    await promiseSteps();
    expect(shownSet(state())).toEqual(["Small shop", ["Clerk"], ""]);
    unmount();
  });

  it("says nothing of the set left when its read fails after the set chosen last answered", async () => {
    const { state, unmount } = await movedOn("shop");
    reads.held.get("shop").resolve(SHOP);
    await promiseSteps();
    reads.held.get("family").reject(Object.assign(new Error("Server error"), { status: 500 }));
    await promiseSteps();
    expect(shownSet(state())).toEqual(["Small shop", ["Clerk"], ""]);
    unmount();
  });

  it("shows no set and no failure on the list of sets when the set left answers after Back", async () => {
    const { state, unmount } = await movedOn("");
    reads.held.get("family").reject(Object.assign(new Error("Server error"), { status: 500 }));
    await promiseSteps();
    expect(shownSet(state())).toEqual([null, null, ""]);
    unmount();
  });
});
