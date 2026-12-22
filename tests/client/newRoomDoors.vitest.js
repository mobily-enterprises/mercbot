import { computed, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { attributes, rendered, textOf } from "./ssrRendered.js";

// New room in amazing mode (plan item 13, C-CHAT-01, G-8): its name, then two drawn doors to choose who can come in, a
// glass door for an open room (anyone in the home) and a wooden one with a lock for a private room (only who's invited),
// a real choice with radio semantics and the arrow keys; and Mercbot comes in with the person, the room made asking for
// the home's main bot (the server seats him, newRoomHasMainBot.integration.test.js). Classic's New room is as it was:
// its two radios, and a room with nobody but its maker. The chat routes are a stand-in that notes each call.
const log = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    create: async (choice) => {
      log.push(["create", choice]);
      return { chat: { id: "55", kind: choice.kind, title: choice.title, people: [], bots: [] } };
    }
  }
}));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));

const { default: MercbotNewChat } = await import("../../src/components/mercbot/MercbotNewChat.vue");
const { default: MercbotRoomDoors } = await import("../../src/components/mercbot/MercbotRoomDoors.vue");
const { useNewChat } = await import("../../src/components/mercbot/useNewChat.js");

const choice = (extra = {}) => ({ kind: "public", name: "", problem: "", ...extra });
const newRoom = async (props) => (await rendered(MercbotNewChat, { bots: [], homeName: "Rossi family", ...props })).html;
/** Each door: its accessible name and whether it's the one chosen. */
const doors = (html) => [...html.matchAll(/<button([^>]*role="radio"[^>]*)>/gu)].map(([, opening]) => {
  const found = attributes(opening);
  return [found["aria-label"], found["aria-checked"]];
});

beforeEach(() => {
  log.length = 0;
});

describe("New room's two doors", () => {
  it("show in amazing mode: an open glass door, chosen, and a private one with a lock, each saying who can come in", async () => {
    const html = await newRoom({ choice: choice(), amazing: true });
    expect(html).toContain('role="radiogroup"');
    expect(doors(html)).toEqual([
      ["Open room: anyone in Rossi family can come in", "true"],
      ["Private room: only who you invite", "false"]
    ]);
    expect(textOf(html)).toContain("Mercbot comes in with you.");
    expect(/<input[^>]*id="mb-new-chat-name"[^>]*>/u.test(html)).toBe(true);
    // No Classic radios: the doors are the choice.
    expect(html.includes('name="mb-new-chat-kind"')).toBe(false);
  });

  it("show the private door chosen once it's picked", async () => {
    expect(doors(await newRoom({ choice: choice({ kind: "private" }), amazing: true })).map(([, checked]) => checked)).toEqual(["false", "true"]);
  });

  it("are drawn, each its own picture: the glass door's pane, the wooden door's lock", async () => {
    const html = (await rendered(MercbotRoomDoors, { kind: "public", homeName: "Rossi family" })).html;
    expect(html).toContain("mb-room-doors__glass");
    expect(html).toContain("mb-room-doors__lock");
  });

  it("pick with a tap, and the arrow keys move between them", async () => {
    const picked = [];
    await rendered(MercbotRoomDoors, { kind: "public", homeName: "Rossi family", onPick: (kind) => picked.push(kind) }, (setup) => {
      setup.choose("private");
      setup.keyed({ key: "ArrowLeft", preventDefault: () => {} }, "private");
      setup.keyed({ key: "ArrowRight", preventDefault: () => {} }, "public");
      setup.keyed({ key: "Tab", preventDefault: () => {} }, "public");
    });
    expect(picked).toEqual(["private", "public", "private"]);
  });

  it("aren't in Classic's New room, which keeps its two radios", async () => {
    const html = await newRoom({ choice: choice() });
    expect(doors(html)).toEqual([]);
    expect(html.includes('name="mb-new-chat-kind"')).toBe(true);
    expect(textOf(html)).not.toContain("Mercbot comes in with you.");
  });
});

describe("a room made in amazing mode", () => {
  /** New room's flow, as the shell has it, in amazing mode or not. */
  function flow(amazing) {
    return useNewChat({
      currentChat: computed(() => null),
      currentDraft: ref(""),
      store: { addChat: () => {} },
      showChat: async () => {},
      onMade: () => {},
      reportFailure: () => {},
      amazing: computed(() => amazing)
    });
  }

  it("asks for Mercbot with it, open or private", async () => {
    const made = flow(true);
    made.openNewChat();
    made.changeNewChat({ name: "Rome trip", kind: "private" });
    await made.startNewChat();
    expect(log).toEqual([["create", { kind: "private", title: "Rome trip", people: [], bots: [], withMainBot: true }]]);
  });

  it("but not in Classic, whose room has nobody but its maker", async () => {
    const made = flow(false);
    made.openNewChat();
    made.changeNewChat({ name: "Garden" });
    await made.startNewChat();
    expect(log).toEqual([["create", { kind: "public", title: "Garden", people: [], bots: [] }]]);
  });
});
