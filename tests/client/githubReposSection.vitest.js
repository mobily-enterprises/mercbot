import { reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A bot card's GitHub repositories (D-128): the person's own yeses for the bot's commands, read while Details is open
// and shown only when there is one, each "Always" or "For one task, until" when; Remove asks first, then removes it and
// shows what's left; a read or removal that failed goes to the card; another bot's card starts empty, and an answer
// for the bot before shows nothing there. The bots routes are stand-ins whose answers each test gives.
const route = vi.hoisted(() => ({ reads: [], removals: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    githubRepos: (botId) => new Promise((resolve, reject) => route.reads.push({ botId, resolve, reject })),
    removeGithubRepo: (botId, id) => new Promise((resolve, reject) => route.removals.push({ botId, id, resolve, reject }))
  }
}));
const { default: MercbotGithubReposSection } = await import("../../src/components/mercbot/MercbotGithubReposSection.vue");

const CHEF = { id: "7", name: "Chef" };
const KITCHEN = { id: "r1", fullName: "anna/kitchen", chatBotId: null, expiresAt: null };
const GARDEN = { id: "r2", fullName: "anna/garden", chatBotId: "70", expiresAt: "2026-12-14T17:30:00Z" };
const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });

afterEach(() => {
  route.reads = [];
  route.removals = [];
});

/** The section as a card holds it, on `tab`: the card, the section's state and the failures it handed the card. */
function mountSection(tab) {
  const card = reactive({ bot: CHEF, tab, failures: [] });
  const mounted = bareMountChild(MercbotGithubReposSection, () => ({ bot: card.bot, tab: card.tab, onFailure: (error) => card.failures.push(error) }));
  return { card, section: mounted.state, unmount: mounted.unmount };
}
/** The section drawn once its read answered `repositories`, after `drive`. */
async function drawn(repositories, drive = () => {}) {
  return renderedWithPresses(MercbotGithubReposSection, { bot: CHEF, tab: "details" }, { drive: async (setup) => {
    route.reads.at(-1).resolve({ repositories });
    await promiseSteps();
    await drive(setup);
  } });
}

describe("a bot's GitHub repositories", () => {
  it("are read only on Details", async () => {
    const { card, unmount } = mountSection("files");
    const before = route.reads.map((read) => read.botId);
    card.tab = "details";
    await promiseSteps();
    expect([before, route.reads.map((read) => read.botId)]).toEqual([[], ["7"]]);
    unmount();
  });

  it("show nothing when there are none", async () => {
    const { html } = await drawn([]);
    expect(html).toBe("<!---->");
  });

  it("list each repository as Always or for one task until when", async () => {
    const { html } = await drawn([KITCHEN, GARDEN]);
    expect([
      wordsIn(html, /^<p id="mb-github-repos-title"/u), wordsIn(html, /^<p class="mb-github-repos__sentence"/u), wordsIn(html, /^<span class="mb-github-repos__text"/u)
    ]).toEqual([
      ["GitHub repositories"], ["Chef may use these in its commands, as you allowed on its cards."],
      ["anna/kitchen Always", "anna/garden For one task, until Dec 14, 05:30 PM"]
    ]);
  });

  it("ask before one is removed, naming it and what removing it means", async () => {
    const { drawn: parts, setup } = await drawn([KITCHEN, GARDEN], (shown) => shown.askRemove(GARDEN));
    pressOf(parts, "MercbotIconButton", "Remove anna/kitchen")();
    const question = parts.find((each) => each.name === "MercbotConfirmDialog").props;
    expect([question.modelValue, question.title, question.text, question.confirmLabel, setup.removing.fullName]).toEqual([
      true, "Remove anna/garden?", "Chef will ask you again before its commands use it.", "Remove", "anna/kitchen"
    ]);
  });

  it("remove it once confirmed, showing what's left", async () => {
    const { section, unmount } = mountSection("details");
    route.reads[0].resolve({ repositories: [KITCHEN, GARDEN] });
    await promiseSteps();
    section().askRemove(GARDEN);
    const removed = section().confirmRemove();
    route.removals[0].resolve({ repositories: [KITCHEN] });
    await removed;
    expect([route.removals.map(({ botId, id }) => [botId, id]), section().repositories]).toEqual([[["7", "r2"]], [KITCHEN]]);
    unmount();
  });

  it("hand a read that failed to the card", async () => {
    const { card, unmount } = mountSection("details");
    route.reads[0].reject(OFFLINE);
    await promiseSteps();
    expect(card.failures).toEqual([OFFLINE]);
    unmount();
  });

  it("hand a removal that failed to the card, keeping the list", async () => {
    const { card, section, unmount } = mountSection("details");
    route.reads[0].resolve({ repositories: [KITCHEN] });
    await promiseSteps();
    section().askRemove(KITCHEN);
    const removed = section().confirmRemove();
    route.removals[0].reject(OFFLINE);
    await removed;
    expect([card.failures, section().repositories]).toEqual([[OFFLINE], [KITCHEN]]);
    unmount();
  });

  it("start empty on another bot's card", async () => {
    const { card, section, unmount } = mountSection("details");
    route.reads[0].resolve({ repositories: [KITCHEN] });
    await promiseSteps();
    card.bot = { id: "8", name: "Shopper" };
    await promiseSteps();
    expect([section().repositories, route.reads.map((read) => read.botId)]).toEqual([[], ["7", "8"]]);
    unmount();
  });

  it("show nothing of the bot before's answer that came after another bot's card opened", async () => {
    const { card, section, unmount } = mountSection("details");
    card.bot = { id: "8", name: "Shopper" };
    await promiseSteps();
    route.reads[0].resolve({ repositories: [KITCHEN] });
    await promiseSteps();
    const late = section().repositories;
    route.reads[1].resolve({ repositories: [GARDEN] });
    await promiseSteps();
    expect([late, section().repositories]).toEqual([[], [GARDEN]]);
    unmount();
  });
});
