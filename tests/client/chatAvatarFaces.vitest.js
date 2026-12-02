import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A chat's avatar (D-112) in the sidebar, the header, details and the palette: a direct chat's bot as its own face; any
// other chat as a cluster of who's in it besides the person, people by their initials and bots by their faces, at most
// four, laid out by how many; a chat of no one else yet as the person's own initials. The bot's face is a stand-in.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));

const { default: MercbotChatAvatar } = await import("../../src/components/mercbot/MercbotChatAvatar.vue");

const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CARA = { userId: "3", name: "Cara Bianchi" };
const DAN = { userId: "4", name: "Dan Ferri" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const SHOPPER = { chatBotId: "80", botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archived: false };
const room = (extra) => ({ id: "9", kind: "public", directBotId: null, people: [ANNA], bots: [], ...extra });

/** The avatar's faces as Anna sees them (each its key and initials), and where each sits ([x, y, size]). */
function avatar(chat, size = 24) {
  const mounted = bareMount(MercbotChatAvatar, { chat, me: "1", size });
  const { faces, places } = mounted.setup;
  mounted.unmount();
  return { faces: faces.map((face) => [face.key, face.initials ?? null]), places: places.map(({ x, y, d }) => [x, y, d]) };
}

describe("a chat's avatar", () => {
  it("is a direct chat's bot, by its own face", () => {
    expect(avatar(room({ kind: "private", directBotId: "7", bots: [CHEF] }))).toEqual({ faces: [["bot-7", null]], places: [[0, 0, 24]] });
  });

  it("is the others in a room, people then bots, not the person looking, two corner to corner", () => {
    expect(avatar(room({ people: [ANNA, BEN], bots: [CHEF] }))).toEqual({
      faces: [["person-2", "BR"], ["bot-7", null]],
      places: [[0, 0, 15], [9, 9, 15]]
    });
  });

  it("puts three as one on top and two below, and four or more as the first four in a grid", () => {
    expect(avatar(room({ people: [ANNA, BEN, CARA], bots: [CHEF] })).places).toEqual([[5.5, 0, 13], [0, 11, 13], [11, 11, 13]]);
    expect(avatar(room({ people: [ANNA, BEN, CARA, DAN], bots: [CHEF, SHOPPER] }))).toEqual({
      faces: [["person-2", "BR"], ["person-3", "CB"], ["person-4", "DF"], ["bot-7", null]],
      places: [[0, 0, 12], [12, 0, 12], [0, 12, 12], [12, 12, 12]]
    });
  });

  it("is the person's own initials in a chat of no one else yet, none outside the shell", () => {
    expect(avatar(room({}))).toEqual({ faces: [["you", ""]], places: [[0, 0, 24]] });
  });
});
