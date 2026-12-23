import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { buttonNamed, textOf, wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// Hiring and changing bots by asking (plan item 42): the Hire card a bot's propose_bots leaves under its reply (a message
// of kind "hire"), each suggested bot with its face, name, tag, one line and an Add the person presses, which adds it
// through Add bots' own route; the Undo of a rename, a tone or a resume, back through Classic's routes; and the card that
// adds text to a bot's knowledge, which shows the text going in rather than a Before of nothing.
const added = [];
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    addBots: vi.fn(async (body) => {
      added.push(body);
      return { bots: [{ id: "31", name: "Penny" }], added: ["31"], skipped: [] };
    })
  }
}));
// The room a hired bot walks into, through a room's own Add a bot route (chatsApi.addBot); a room's refusal in its words.
const roomed = [];
let roomRefuses = null;
vi.mock("../../src/components/mercbot/chatsApi.js", async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    chatsApi: {
      ...original.chatsApi,
      addBot: vi.fn(async (chatId, botId) => {
        if (roomRefuses) throw roomRefuses;
        roomed.push([chatId, botId]);
        return { chat: { id: chatId, bots: [{ botId }] } };
      })
    }
  };
});
// A folder a bot made, with something put in it since: its Undo is refused before anything is removed.
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  filesApi: {
    list: vi.fn(async () => ({ entries: [{ name: "notes.txt", type: "file" }] })),
    remove: vi.fn(async () => {
      throw new Error("A folder with something in it is never removed.");
    })
  }
}));
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: () => false }) }));
vi.mock("../../src/components/apps/MercbotViewCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotAppDraftCard.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/MercbotFieldRemovalCard.vue", () => ({ default: { render: () => null } }));
const { default: MercbotHireCard } = await import("../../src/components/mercbot/MercbotHireCard.vue");
const { default: MercbotTimeline } = await import("../../src/components/mercbot/MercbotTimeline.vue");
const { default: MercbotUndoChip } = await import("../../src/components/mercbot/MercbotUndoChip.vue");
const { hireRequest, hireStanding } = await import("../../src/components/mercbot/hireCard.js");
const { FOLDER_IN_USE, undoBotChange } = await import("../../src/components/mercbot/botUndo.js");
const { MERCBOT_CHAT_KEY } = await import("../../src/components/mercbot/shellChat.js");

const PENNY = { key: "library:bookkeeper", library: "bookkeeper", name: "Penny", tag: "bookkeeper", description: "Keeps your books tidy.", shape: "cloud", color: "#2E7D32", inHome: false };
const COOK = { key: "home:12", home: "12", name: "Cook", tag: "cook", description: "Plans the week's meals.", shape: "puff", color: "#E65100", inHome: false };
const SCOUT = { key: "library:scout", library: "scout", name: "Scout", tag: "researcher", description: "Finds things out.", shape: "cloud", color: "#1565C0", inHome: true };
const hire = (bots, forId = "1") => ({ id: "40", kind: "hire", role: "bot", authorBotId: "7", createdAt: "2026-12-21T10:00:00.000Z", body: { text: "Bots for your bakery", bots, for: { id: forId, name: "Anna" } } });

/** The Hire card drawn in a shell's chat (MercbotShell provides it), with the page's own provides on top. */
const SHELL = { [MERCBOT_CHAT_KEY]: { updateChat: () => {} } };
const hireCard = (props, page = {}) => renderedWithPresses(MercbotHireCard, props, { ...page, provide: { ...SHELL, ...page.provide } });

/** How many Add buttons the card shows. */
const adds = (html) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].filter(([, inside]) => textOf(inside) === "Add").length;

beforeEach(() => {
  setCurrentHome("rossi");
  added.length = 0;
  roomed.length = 0;
  roomRefuses = null;
});

describe("the Hire card", () => {
  it("shows each bot with its name, tag and line, and an Add for each not in the home, one already there saying so", async () => {
    const { html } = await hireCard({ message: hire([PENNY, COOK, SCOUT]), me: "1" });
    expect(wordsIn(html, /class="mb-hire__name"/u)).toEqual(["Penny", "Cook", "Scout"]);
    expect(wordsIn(html, /class="mb-hire__tag"/u)).toEqual(["bookkeeper", "cook", "researcher"]);
    expect(wordsIn(html, /class="mb-hire__line"/u)).toEqual(["Keeps your books tidy.", "Plans the week's meals.", "Finds things out."]);
    expect([buttonNamed(html, "Add")?.["aria-label"], adds(html), wordsIn(html, /class="mb-hire__state"/u)])
      .toEqual(["Add Penny", 2, ["Already here"]]);
  });

  it("adds a bot through Add bots' route only when Add is pressed, then says it's added", async () => {
    const { html } = await hireCard({ message: hire([PENNY, COOK]), me: "1" }, { drive: (setup) => setup.add(PENNY) });
    expect(added).toEqual([{ bots: [{ library: "bookkeeper" }] }]);
    expect([wordsIn(html, /class="mb-hire__state"/u), adds(html)]).toEqual([["Added"], 1]);
  });

  it("shows a home bot already among the home's bots as here, though the card was made before it was added", async () => {
    const bots = [{ id: "31", name: "Penny", template: { source: "library", tag: "bookkeeper" }, archivedAt: null }];
    const { html } = await hireCard({ message: hire([PENNY]), me: "1", bots });
    expect([wordsIn(html, /class="mb-hire__state"/u), buttonNamed(html, "Add")]).toEqual([["Already here"], null]);
  });

  it("offers Add only to the person it's for: anyone else reads who can", async () => {
    const { html } = await hireCard({ message: hire([PENNY]), me: "2" });
    expect([buttonNamed(html, "Add"), wordsIn(html, /class="mb-hire__only"/u)]).toEqual([null, ["Only Anna can add these bots."]]);
  });

  describe("a hired bot walks into the room the card is in", () => {
    const ROOM = { id: "20", kind: "public", title: "Bakery", people: [], bots: [] };
    const shell = () => {
      const chats = [];
      return { chats, provide: { [MERCBOT_CHAT_KEY]: { updateChat: (chat) => chats.push(chat) } } };
    };

    it("in a room the person may add bots to, Add brings the new bot into that room too, and the room shows it", async () => {
      const { chats, provide } = shell();
      const { html } = await hireCard({ message: hire([PENNY]), me: "1", chat: ROOM }, { provide, drive: (setup) => setup.add(PENNY) });
      expect([added, roomed, chats]).toEqual([[{ bots: [{ library: "bookkeeper" }] }], [["20", "31"]], [{ id: "20", bots: [{ botId: "31" }] }]]);
      expect(wordsIn(html, /class="mb-hire__state"/u)).toEqual(["Added"]);
    });

    it("in Mercbot's own chat, or a private room the person isn't in, Add only puts the bot in the home", async () => {
      const den = { id: "9", kind: "direct", title: "Mercbot", directBotId: "7", people: [], bots: [] };
      const notIn = { id: "21", kind: "private", title: "Secret", visiting: true, people: [], bots: [] };
      await hireCard({ message: hire([PENNY]), me: "1", chat: den }, { drive: (setup) => setup.add(PENNY) });
      await hireCard({ message: hire([PENNY]), me: "1", chat: notIn }, { drive: (setup) => setup.add(PENNY) });
      expect([added.length, roomed]).toEqual([2, []]);
    });

    it("says in the room's words when the bot was hired but couldn't come into the room", async () => {
      roomRefuses = Object.assign(new Error("Bots can't join an archived room."), { status: 409 });
      const { html } = await hireCard({ message: hire([PENNY]), me: "1", chat: ROOM }, { drive: (setup) => setup.add(PENNY) });
      expect([wordsIn(html, /class="mb-hire__state"/u), wordsIn(html, /class="mb-hire__failed"/u)])
        .toEqual([["Added"], ["Penny is in the home, but couldn't come into this room: Bots can't join an archived room."]]);
    });
  });

  describe("where a suggested bot stands", () => {
    const following = (archivedAt) => ({ id: "31", name: "Penny", template: { source: "library", tag: "bookkeeper" }, archivedAt });
    const none = new Set();

    it("is added once this card added it, whatever the home's bots say", () => {
      expect(hireStanding(PENNY, { added: new Set([PENNY.key]), bots: [following("2026-12-01T00:00:00.000Z")] })).toBe("added");
    });

    it("is here when a live bot of the home follows its Mercbot template", () => {
      expect(hireStanding(PENNY, { added: none, bots: [following("2026-12-01T00:00:00.000Z"), following(null)] })).toBe("here");
    });

    it("is away when the only bots following its Mercbot template are archived", () => {
      expect(hireStanding(PENNY, { added: none, bots: [following("2026-12-01T00:00:00.000Z")] })).toBe("away");
    });

    it("goes by what the card was made with while the home's bots load, or for a home's own bot", () => {
      expect([
        hireStanding(SCOUT, { added: none }),
        hireStanding({ ...SCOUT, archivedInHome: true }, { added: none }),
        hireStanding(PENNY, { added: none }),
        hireStanding({ ...COOK, inHome: true }, { added: none, bots: [] })
      ]).toEqual(["here", "away", "open", "here"]);
    });

    it("is open when no bot of the home follows its Mercbot template", () => {
      expect(hireStanding(PENNY, { added: none, bots: [{ id: "32", name: "Scout", template: { source: "library", tag: "researcher" }, archivedAt: null }] })).toBe("open");
    });
  });

  it("sends a Mercbot template by its name, a home's own by its id with the look it was shown in", () => {
    expect([hireRequest(PENNY), hireRequest(COOK)]).toEqual([{ library: "bookkeeper" }, { home: "12", name: "Cook", shape: "puff", color: "#E65100" }]);
  });

  it("is the card the timeline shows for a hire message", async () => {
    const chat = { id: "9", kind: "direct", title: "Mercbot", directBotId: "7", people: [], bots: [] };
    const { html } = await renderedWithPresses(MercbotTimeline, { me: "1", chat, messages: [hire([PENNY])] }, { provide: SHELL });
    expect(wordsIn(html, /class="mb-hire__name"/u)).toEqual(["Penny"]);
  });
});

describe("the Undo of a bot change made by asking", () => {
  const routes = () => {
    const calls = [];
    return {
      calls,
      bots: {
        update: async (botId, changes) => { calls.push(["update", botId, changes]); return { bot: { id: botId, ...changes } }; },
        archiveBot: async (botId) => { calls.push(["archive", botId]); return { bot: { id: botId } }; }
      }
    };
  };

  it("puts a bot's name back, as its card renames it", async () => {
    const { calls, bots } = routes();
    expect(await undoBotChange({ op: "renameBot", botId: "31", name: "Penny" }, { bots })).toBeNull();
    expect(calls).toEqual([["update", "31", { name: "Penny" }]]);
  });

  it("puts a bot's tone back, the home's included, as Settings sets it", async () => {
    const { calls, bots } = routes();
    await undoBotChange({ op: "botTone", botId: "31", tone: "home" }, { bots });
    await undoBotChange({ op: "botTone", botId: "31", tone: "serious" }, { bots });
    expect(calls).toEqual([["update", "31", { tone: "home" }], ["update", "31", { tone: "serious" }]]);
  });

  it("archives again a bot brought back, as its card's Archive does", async () => {
    const { calls, bots } = routes();
    await undoBotChange({ op: "archiveBot", botId: "31" }, { bots });
    expect(calls).toEqual([["archive", "31"]]);
  });
});

describe("the Undo chip on a bot's change line, refused", () => {
  /** The chip pressed once over `undo`: what it then shows, and the words the page was told of the failure. */
  async function pressed(undo) {
    const told = [];
    const shell = { updateChat: () => {}, reportFailure: (words) => told.push(words) };
    const { html } = await renderedWithPresses(MercbotUndoChip, { undo }, { provide: { [MERCBOT_CHAT_KEY]: shell }, drive: (setup) => setup.press() });
    return { told, undo: buttonNamed(html, "Undo"), undone: wordsIn(html, /class="mb-timeline__event-link"/u) };
  }

  it("says a folder with something in it since stays, and offers Undo again", async () => {
    expect(await pressed({ op: "removeFolder", botId: "7", path: "Reports", chatId: "20" }))
      .toEqual({ told: [FOLDER_IN_USE], undo: { type: "button", class: "mb-timeline__event-link" }, undone: ["Undo"] });
  });

  it("says the server's refusal in its words, and offers Undo again", async () => {
    roomRefuses = Object.assign(new Error("Bots can't join an archived room."), { status: 409 });
    expect(await pressed({ op: "addBot", chatId: "20", botId: "31" }))
      .toEqual({ told: ["Bots can't join an archived room."], undo: { type: "button", class: "mb-timeline__event-link" }, undone: ["Undo"] });
  });

  it("says it didn't work when the server gave no words, and offers Undo again", async () => {
    roomRefuses = new Error("fetch failed");
    expect(await pressed({ op: "addBot", chatId: "20", botId: "31" }))
      .toEqual({ told: ["That didn't work. Try again."], undo: { type: "button", class: "mb-timeline__event-link" }, undone: ["Undo"] });
  });
});

describe("the card adding text to a bot's knowledge", () => {
  const knowledge = {
    id: "41", kind: "choice", role: "bot", authorBotId: "7", createdAt: "2026-12-21T10:00:00.000Z",
    body: {
      question: "Add this to Penny's knowledge? Penny will use it when it helps.", options: ["Yes", "No"],
      change: { before: "", after: "Croissants €2.50" },
      action: { id: "add_knowledge", args: { botId: "31", botName: "Penny", text: "Croissants €2.50" } }
    }
  };

  it("says what goes into which bot's knowledge, the text alone, with no Before", async () => {
    const chat = { id: "9", kind: "direct", title: "Mercbot", directBotId: "7", people: [], bots: [] };
    const { html } = await renderedWithPresses(MercbotTimeline, { me: "1", chat, messages: [knowledge] });
    expect(wordsIn(html, /class="mb-choice__change-(label|text)/u)).toEqual(["Add to Penny's knowledge", "Croissants €2.50"]);
  });
});
