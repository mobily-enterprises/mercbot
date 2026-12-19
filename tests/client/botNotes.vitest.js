import { reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { PLACE_ALERT, wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A bot card's notes (D-305): its title, each note's words with the chat it was learned in under them ("a chat" for one
// with no name), newest first as the server answers; the empty state; the skeleton while the read is on its way and a
// read that failed said in place; the ⋯ menu with Remove only for those who may remove; and Remove, once confirmed,
// taking the note off the list. The bots routes are stand-ins whose answers each test gives.
const route = vi.hoisted(() => ({ reads: [], removals: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    botNotes: (botId) => new Promise((resolve, reject) => route.reads.push({ botId, resolve, reject })),
    removeBotNote: (botId, id) => new Promise((resolve, reject) => route.removals.push({ botId, id, resolve, reject }))
  }
}));
const { default: MercbotNotesSection } = await import("../../src/components/mercbot/MercbotNotesSection.vue");

const CHEF = { id: "7", name: "Chef" };
const VEGETARIAN = { id: "12", text: "Xavier is vegetarian", learnedIn: { id: "40", name: "Dinner plans", kind: "private" }, createdAt: "2026-12-14T09:00:00Z" };
const COFFEE = { id: "11", text: "Anna takes her coffee black", learnedIn: { id: "41", name: null, kind: "direct" }, createdAt: "2026-12-13T09:00:00Z" };
const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });

afterEach(() => {
  route.reads = [];
  route.removals = [];
});

/** The section drawn once its read answered `notes` and `canRemove` (never answered: `answer` null). */
async function drawn(answer) {
  return renderedWithPresses(MercbotNotesSection, { bot: CHEF, tab: "details" }, { drive: async () => {
    if (answer) route.reads.at(-1).resolve(answer);
    await promiseSteps();
  } });
}
/** The labels of the menus' openers drawn. */
const openers = (parts) => parts.filter((each) => each.name === "MercbotIconButton").map((each) => each.props.label);

describe("a bot's notes on its card", () => {
  it("list each note's words with where it was learned under them, in the server's order", async () => {
    const { html } = await drawn({ notes: [VEGETARIAN, COFFEE], canRemove: false });
    expect([wordsIn(html, /^<p id="mb-notes-title"/u), wordsIn(html, /^<span class="mb-notes__text"/u)]).toEqual([
      ["Chef's notes"], ["Xavier is vegetarian Learned in Dinner plans", "Anna takes her coffee black Learned in a chat"]
    ]);
  });

  it("say the bot hasn't noted anything yet when there are none", async () => {
    const { html } = await drawn({ notes: [], canRemove: true });
    expect(wordsIn(html, /^<p class="mb-notes__empty"/u)).toEqual(["Chef hasn't noted anything yet. It notes what it learns while it works."]);
  });

  it("show a list's shape while they're read", async () => {
    const { html } = await drawn(null);
    expect(html).toMatch(/v-skeleton-loader__list-item-two-line/u);
  });

  it("say in place that a read failed, with Try again", async () => {
    const { html } = await renderedWithPresses(MercbotNotesSection, { bot: CHEF, tab: "details" }, { drive: async () => {
      route.reads.at(-1).reject(OFFLINE);
      await promiseSteps();
    } });
    expect([PLACE_ALERT.test(html), wordsIn(html, /^<div class="v-alert__content"/u)]).toEqual([true, ["Chef's notes couldn't be loaded. Couldn't reach Mercbot. Check your connection and try again."]]);
  });

  it("offer each note's menu to those who may remove it", async () => {
    const { drawn: parts } = await drawn({ notes: [VEGETARIAN, COFFEE], canRemove: true });
    expect(openers(parts)).toEqual(["More for this note", "More for this note"]);
  });

  it("offer no menu to those who may not", async () => {
    const { drawn: parts } = await drawn({ notes: [VEGETARIAN, COFFEE], canRemove: false });
    expect(openers(parts)).toEqual([]);
  });

  it("take a note off the list once its removal is confirmed", async () => {
    const card = reactive({ bot: CHEF, tab: "details", failures: [] });
    const mounted = bareMountChild(MercbotNotesSection, () => ({ bot: card.bot, tab: card.tab, onFailure: (error) => card.failures.push(error) }));
    route.reads[0].resolve({ notes: [VEGETARIAN, COFFEE], canRemove: true });
    await promiseSteps();
    mounted.state().removing = VEGETARIAN;
    const removed = mounted.state().confirmRemove();
    route.removals[0].resolve({ removed: "12" });
    await removed;
    expect([route.removals.map(({ botId, id }) => [botId, id]), mounted.state().notes.map((note) => note.id)]).toEqual([[["7", "12"]], ["11"]]);
    mounted.unmount();
  });

  it("take a note off the list when the server says it's already gone, with nothing to report", async () => {
    const card = reactive({ bot: CHEF, tab: "details", failures: [] });
    const mounted = bareMountChild(MercbotNotesSection, () => ({ bot: card.bot, tab: card.tab, onFailure: (error) => card.failures.push(error) }));
    route.reads[0].resolve({ notes: [VEGETARIAN, COFFEE], canRemove: true });
    await promiseSteps();
    mounted.state().removing = VEGETARIAN;
    const removed = mounted.state().confirmRemove();
    route.removals[0].reject(Object.assign(new Error("That note isn't there any more."), { status: 404, code: "bots_note_not_found" }));
    await removed;
    expect([card.failures, mounted.state().notes.map((note) => note.id)]).toEqual([[], ["11"]]);
    mounted.unmount();
  });

  it("hand a removal that failed to the card, keeping the note", async () => {
    const card = reactive({ bot: CHEF, tab: "details", failures: [] });
    const mounted = bareMountChild(MercbotNotesSection, () => ({ bot: card.bot, tab: card.tab, onFailure: (error) => card.failures.push(error) }));
    route.reads[0].resolve({ notes: [VEGETARIAN], canRemove: true });
    await promiseSteps();
    mounted.state().removing = VEGETARIAN;
    const removed = mounted.state().confirmRemove();
    route.removals[0].reject(OFFLINE);
    await removed;
    expect([card.failures, mounted.state().notes.map((note) => note.id)]).toEqual([[OFFLINE], ["12"]]);
    mounted.unmount();
  });
});
