import { nextTick } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// Choosing another repository on a bot's GitHub card (D-128): typing searches 250 ms after it stops; More adds the next
// page, and asks nothing more while a page is on its way; a newer search's answer is the one shown, an older one's
// dropped; choosing the bot's own repository is no change (null), any other is that repository. The pause is the card's
// own: it passes here on a moved clock. The repositories route is a stand-in whose answers each test gives.
const route = vi.hoisted(() => ({ asked: [] }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: { githubRepositories: (words, after) => new Promise((resolve) => route.asked.push({ words, after, answer: resolve })) }
}));
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const { default: MercbotGithubRepoPick } = await import("../../src/components/mercbot/MercbotGithubRepoPick.vue");

const PROPOSED = { fullName: "anna/kitchen", private: true, write: true };
const repo = (id, fullName) => ({ id, fullName, private: false, write: false });
const page = (repositories, next = null) => ({ repositories, next, installUrl: "" });

afterEach(() => {
  route.asked = [];
  vi.useRealTimers();
});

/** The search open, the card's own state and what it emitted. */
function picker() {
  const picked = [];
  const card = bareMount(MercbotGithubRepoPick, { proposed: PROPOSED, open: true, onPick: (repository) => picked.push(repository) });
  card.setup.searching = true;
  return { card, picked };
}
const asks = () => route.asked.map(({ words, after }) => [words, after]);

describe("searching your repositories", () => {
  it("asks nothing 249 ms after typing stops, and asks for the words at 250 ms", async () => {
    vi.useFakeTimers();
    const { card } = picker();
    card.setup.words = "kit ";
    await nextTick();
    vi.advanceTimersByTime(249);
    const before = asks();
    vi.advanceTimersByTime(1);
    expect([before, asks()]).toEqual([[], [["kit", null]]]);
    card.unmount();
  });

  it("waits again while typing goes on", async () => {
    vi.useFakeTimers();
    const { card } = picker();
    card.setup.words = "k";
    await nextTick();
    vi.advanceTimersByTime(200);
    card.setup.words = "ki";
    await nextTick();
    vi.advanceTimersByTime(249);
    const before = asks();
    vi.advanceTimersByTime(1);
    expect([before, asks()]).toEqual([[], [["ki", null]]]);
    card.unmount();
  });

  it("adds the next page after the first with More", async () => {
    const { card } = picker();
    card.setup.look();
    route.asked[0].answer(page([repo(1, "anna/a"), repo(2, "anna/b")], "page-2"));
    await promiseSteps();
    card.setup.look({ more: true });
    route.asked[1].answer(page([repo(3, "anna/c")]));
    await promiseSteps();
    expect([asks(), card.setup.found.map((each) => each.fullName), card.setup.next]).toEqual([[["", null], ["", "page-2"]], ["anna/a", "anna/b", "anna/c"], null]);
    card.unmount();
  });

  it("asks nothing more with More while a page is on its way", async () => {
    const { card } = picker();
    card.setup.look();
    card.setup.look({ more: true });
    expect(asks()).toEqual([["", null]]);
    card.unmount();
  });

  it("shows the newer search's answer, dropping the older one's that came late", async () => {
    const { card } = picker();
    card.setup.look();
    card.setup.words = "gar";
    card.setup.look();
    route.asked[1].answer(page([repo(5, "anna/garden")]));
    await promiseSteps();
    route.asked[0].answer(page([repo(1, "anna/a")]));
    await promiseSteps();
    expect([card.setup.found.map((each) => each.fullName), card.setup.loading]).toEqual([["anna/garden"], false]);
    card.unmount();
  });
});

describe("choosing a repository", () => {
  it("is no change when it's the bot's own", () => {
    const { card, picked } = picker();
    card.setup.choose({ ...PROPOSED, id: 9 });
    expect([picked, card.setup.searching]).toEqual([[null], false]);
    card.unmount();
  });

  it("is that repository when it's another", () => {
    const { card, picked } = picker();
    card.setup.choose(repo(5, "anna/garden"));
    expect([picked, card.setup.searching]).toEqual([[repo(5, "anna/garden")], false]);
    card.unmount();
  });
});
