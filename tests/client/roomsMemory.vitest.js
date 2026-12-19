import { computed, nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { KIND_MEANS, publicNotice, readersLine, remembersLine } from "../../src/components/mercbot/chatView.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { entryLine, useCommonKnowledge } from "../../src/components/mercbot/useCommonKnowledge.js";
import { madeLine, useRoomsMemory } from "../../src/components/mercbot/useRoomsMemory.js";
import { rendered } from "./ssrRendered.js";

// What the bots remember, as people see it (D-113): a public chat's composer and first-time notice say who reads it and
// which bots remember it, a private chat's say only its members read it; a bot's card reads its rooms memory and how
// much common knowledge the home has; Settings reads the home's common knowledge, pages through older entries and
// removes one. The routes are a stand-in that records each call.
const calls = vi.hoisted(() => []);
const answers = vi.hoisted(() => new Map());
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      calls.push([options.method || "GET", url]);
      const answer = [...answers].find(([pattern]) => pattern.test(url));
      if (!answer) throw new Error(`No answer for ${url}`);
      return typeof answer[1] === "function" ? answer[1](url) : answer[1];
    }
  })
}));

const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const bot = (name, id) => ({ chatBotId: `7${id}`, botId: id, name });
const chat = (kind, bots) => ({ id: "5", kind, people: [ANNA, BEN], bots });

describe("who reads a chat, and which bots remember it", () => {
  it("names a public chat's bots, which remember it", () => {
    const where = { me: "1", homeName: "Rossi family" };
    expect(readersLine(chat("public", [bot("Chef", "1")]), where)).toBe("Everyone in Rossi family can read this · Chef remembers it");
    expect(readersLine(chat("public", [bot("Chef", "1"), bot("Ada", "2")]), where)).toBe("Everyone in Rossi family can read this · Chef and Ada remember it");
    const four = [bot("Chef", "1"), bot("Ada", "2"), bot("Otto", "3"), bot("Lia", "4")];
    expect(remembersLine(chat("public", four))).toBe("Chef, Ada and 2 more remember it");
    expect(readersLine(chat("public", []), where), "no bots, nothing remembered").toBe("Everyone in Rossi family can read this");
    expect(remembersLine(chat("public", [bot("Chef", "1"), { ...bot("Ada", "2"), archived: true }])), "an archived bot remembers nothing new").toBe("Chef remembers it");
    expect(readersLine(chat("public", [bot("Chef", "1")]), { ...where, short: true }), "a phone's composer").toBe("Everyone can read this");
    expect(readersLine(chat("private", [bot("Chef", "1")]), where), "a private chat names its members only").toBe("Only you, Ben and Chef can read this");
  });

  // A phone's message box shows about 22 letters (User experience pass, D-240): "Only its members can read this" was cut
  // to "Only its members can".
  it("names a private chat's members on a phone's composer in a line short enough to read whole", () => {
    const short = { me: "1", homeName: "Rossi family", short: true };
    const direct = { id: "6", kind: "private", people: [ANNA], bots: [bot("Remy", "1")] };
    expect(readersLine(direct, short)).toBe("Only you and Remy");
    expect(readersLine(chat("private", [bot("Chef", "1")]), short), "three fit too").toBe("Only you, Ben and Chef");
    expect(readersLine(chat("private", [bot("Chef", "1"), bot("Ada", "2")]), short), "more than fits").toBe("Only its members");
    expect(readersLine({ ...direct, bots: [bot("Bartholomew", "1")] }, short), "a long name").toBe("Only its members");
  });

  it("says so once above a public chat's composer, and where a chat's kind is chosen", () => {
    expect(publicNotice("Rossi family", chat("public", [bot("Chef", "1")]))).toEqual({
      title: "This room is public",
      text: "Everyone in Rossi family can read this · Chef remembers it. Its bots remember what's said here in every chat they're in. " +
        "For something only some of you should see, start a private room."
    });
    expect(KIND_MEANS.public("Rossi family")).toBe("Everyone in Rossi family can open it, and its bots remember what's said here in their other chats.");
  });
});

describe("a bot's Rooms memory on its card, and the home's common knowledge in Settings", () => {
  // Dates in the person's language (Settings → Language, else the browser's), as the rest of the app writes them; here
  // the viewer's en-US (tests/client/viewerDefaults.js), named, since the host's browser language isn't the test's.
  it("says when a memory was made and who asked for an entry", () => {
    shellPreferences.language = "en-US";
    try {
      expect(madeLine("2026-11-22T14:05:00.000Z")).toBe("Nov 22, 02:05 PM");
      expect(madeLine("not a time")).toBe("");
      expect(entryLine({ by: { id: "2", name: "Ben" }, viaBot: { id: "7", name: "Chef" } })).toBe("Ben, via Chef");
      expect(entryLine({ by: null, viaBot: null })).toBe("Someone");
    } finally {
      shellPreferences.language = "system";
    }
  });

  it("says when a memory was made in the language the person chose", () => {
    shellPreferences.language = "it";
    try {
      expect(madeLine("2026-11-22T14:05:00.000Z")).toBe("22 nov, 14:05");
    } finally {
      shellPreferences.language = "system";
    }
  });

  const entry = (id) => ({ id, text: `Entry ${id}`, by: { id: "2", name: "Ben" }, viaBot: null, createdAt: "2026-11-22T10:00:00.000Z", canRemove: true });
  const routes = () => {
    setCurrentHome("casa");
    calls.length = 0;
    answers.clear();
    answers.set(/\/bots\/7\/rooms-memory$/u, { roomsMemory: { text: "## Garden\n- [Garden · Anna] tomatoes", madeAt: "2026-11-22T14:05:00.000Z", tokens: 9 } });
    answers.set(/\/common-knowledge\?after=/u, { entries: [entry("1")], next: null });
    answers.set(/\/common-knowledge$/u, { entries: [entry("3"), entry("2")], next: "2" });
    answers.set(/\/common-knowledge\/\d+$/u, { removed: true });
    answers.set(/\/common-knowledge\/count$/u, { count: 50, more: true });
  };

  it("reads the bot's rooms memory and asks the server how much common knowledge the home has, never its entries", async () => {
    routes();
    const failures = [];
    const memory = useRoomsMemory({ bot: () => ({ id: "7", name: "Chef" }), tab: computed(() => "details"), onFailure: (error) => failures.push(error) });
    await nextTick();
    await vi.waitFor(() => expect(memory.loaded.value).toBe(true));
    expect(memory.hasRoomsMemory.value).toBe(true);
    expect(memory.commonCount.value, "counted up to 50, with more").toBe("50+");
    expect(calls).toEqual([
      ["GET", "/api/w/casa/bots/7/rooms-memory"],
      ["GET", "/api/w/casa/common-knowledge/count"]
    ]);
    expect(failures).toEqual([]);
  });

  it("shows the rooms memory formatted, its Markdown headings as headings", async () => {
    routes();
    const { default: MercbotRoomsMemorySection } = await import("../../src/components/mercbot/MercbotRoomsMemorySection.vue");
    const { html } = await rendered(MercbotRoomsMemorySection, { bot: { id: "7", name: "Chef" }, tab: "details" }, async (setup) => {
      await vi.waitFor(() => expect(setup.loaded).toBe(true));
    });
    const memory = /<div class="mb-memory__text mb-rich">([\s\S]*?)<\/div>/u.exec(html)?.[1];
    expect(memory).toBe("<h2>Garden</h2>\n<ul>\n<li>[Garden · Anna] tomatoes</li>\n</ul>\n");
  });

  it("reads the home's common knowledge, pages through older entries and removes one", async () => {
    routes();
    const failures = [];
    const common = useCommonKnowledge({ onFailure: (error) => failures.push(error) });
    await common.load();
    expect(common.loaded.value).toBe(true);
    expect(common.entries.value.map((kept) => kept.id)).toEqual(["3", "2"]);
    await common.loadMore();
    expect(common.entries.value.map((kept) => kept.id)).toEqual(["3", "2", "1"]);
    expect(common.next.value).toBeNull();
    common.removing.value = common.entries.value[1];
    await common.confirmRemove();
    expect(common.entries.value.map((kept) => kept.id)).toEqual(["3", "1"]);
    expect(calls).toEqual([
      ["GET", "/api/w/casa/common-knowledge"],
      ["GET", "/api/w/casa/common-knowledge?after=2"],
      ["DELETE", "/api/w/casa/common-knowledge/2"]
    ]);
    expect(failures).toEqual([]);
  });
});
