import { computed, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useBotInstructions } from "../../src/components/mercbot/useBotInstructions.js";
import { useBotLibrary } from "../../src/components/mercbot/useBotLibrary.js";
import { useBotRoutines } from "../../src/components/mercbot/useBotRoutines.js";
import { useNewBot } from "../../src/components/mercbot/useNewBot.js";

// A bot's card read again for another bot before an answer for the one before arrives (a quick switch in Details), and
// a new bot refused: the late answer never shows on the other bot's card, and the refusal is said in the server's words.
// The routes are a stand-in that records each call and answers what the server would; an answer held back (`held`)
// arrives only when the test lets it go.
const calls = vi.hoisted(() => []);
const answers = vi.hoisted(() => ({ byUrl: new Map() }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  isGenericHttpErrorMessage: (error) => /^Request failed with status \d+\.$/u.test(String(error?.message || "")),
  createHttpClient: () => ({
    async request(url, options = {}) {
      const key = `${options.method || "GET"} ${url}`;
      calls.push(key);
      const answer = answers.byUrl.get(key);
      const given = typeof answer === "function" ? await answer() : answer;
      if (given instanceof Error) throw given;
      return given ?? {};
    }
  })
}));

/** An answer held back until `release` lets it go. */
function held(value) {
  let release;
  const promise = new Promise((resolve) => { release = () => resolve(value); });
  return { answer: () => promise, release };
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));
const chef = { id: "7", name: "Chef" };
const shopper = { id: "8", name: "Shopper" };

beforeEach(() => {
  calls.length = 0;
  answers.byUrl = new Map();
  setCurrentHome("casa");
});

describe("a bot's card switched to another bot before an answer arrives", () => {
  it("shows the routines of the bot it is now on, not the late ones of the bot before", async () => {
    const chefs = held({ routines: [{ id: "1", name: "Chef's", botId: "7", enabled: true }] });
    answers.byUrl.set("GET /api/w/casa/bots/7/routines", chefs.answer);
    answers.byUrl.set("GET /api/w/casa/bots/8/routines", { routines: [{ id: "2", name: "Shopper's", botId: "8", enabled: true }] });
    const shown = ref(chef);
    const card = useBotRoutines({ bot: () => shown.value, chat: () => null, tab: computed(() => "details"), onEdit: () => {}, onFailure: () => {}, onNotify: () => {} });
    await settled();
    shown.value = shopper;
    await settled();
    chefs.release();
    await settled();
    expect(card.routines.value.map((routine) => routine.name)).toEqual(["Shopper's"]);
    expect(card.routinesLoaded.value).toBe(true);
  });

  it("keeps the instructions of the bot it is now on when additions saved for the bot before answer late", async () => {
    answers.byUrl.set("GET /api/w/casa/bots/7/instructions", { template: null, additions: "Be brief.", canChange: true });
    answers.byUrl.set("GET /api/w/casa/bots/8/instructions", { template: null, additions: "Buy local.", canChange: true });
    const saved = held({ bot: { id: "7", name: "Chef" } });
    answers.byUrl.set("PATCH /api/w/casa/bots/7", saved.answer);
    const shown = ref(chef);
    const changed = [];
    const card = useBotInstructions({
      bot: () => shown.value, tab: computed(() => "details"), activity: () => null, onSaved: (bot) => changed.push(bot.id), onFailure: () => {}
    });
    await settled();
    await card.editAdditions();
    card.additionsDraft.value = "Be very brief.";
    const saving = card.saveAdditions();
    shown.value = shopper;
    await settled();
    saved.release();
    await saving;
    await settled();
    expect(card.instructions.value.additions).toBe("Buy local.");
    expect(changed, "the bot whose additions were saved is still told of").toEqual(["7"]);
  });

  it("keeps the Library of the bot it is now on when a pin for the bot before answers late", async () => {
    const item = (path, extra = {}) => ({ path, name: path, kind: "file", messageId: "1", createdAt: "2026-11-20T10:00:00Z", pinned: false, ...extra });
    answers.byUrl.set("GET /api/w/casa/bots/7/library", { items: [item("menu.txt")] });
    answers.byUrl.set("GET /api/w/casa/bots/8/library", { items: [item("list.txt")] });
    const pinned = held({ items: [item("menu.txt", { pinned: true })] });
    answers.byUrl.set("POST /api/w/casa/bots/7/library/pin", pinned.answer);
    const shown = ref(chef);
    const card = useBotLibrary({ bot: () => shown.value, tab: computed(() => "library"), activity: () => null, onFailure: () => {}, onMessages: () => {} });
    await settled();
    const button = { getBoundingClientRect: () => ({ left: 0, bottom: 0 }) };
    card.openItemMenu({ type: "click", currentTarget: button }, card.libraryItems.value[0]);
    card.itemMenu.value.items.find((entry) => entry.title === "Pin").run();
    shown.value = shopper;
    await settled();
    pinned.release();
    await settled();
    expect(card.libraryItems.value.map((entry) => entry.path)).toEqual(["list.txt"]);
  });
});

describe("a new bot refused", () => {
  it("says why in the server's words, keeping Add bots open", async () => {
    answers.byUrl.set("POST /api/w/casa/bots/from-template", Object.assign(new Error("There's no bot template at that link."), { status: 404 }));
    const opened = [];
    const made = useNewBot({ team: { updateBot() {}, async loadBots() {} }, openDirect: async (botId) => { opened.push(botId); }, notify: () => {} });
    made.openNewBot("gone-abc");
    await made.createBot({ name: "Otto", link: "gone-abc" });
    expect([made.newBotOpen.value, made.createError.value, opened]).toEqual([true, "There's no bot template at that link.", []]);
  });
});
