import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { roomPickerSections, SEARCH_ABOVE } from "../../src/components/mercbot/roomPickerSections.js";
import { bareMount } from "./bareMount.js";

// Go to a room (amazing mode, D-322): every place the person can go, grouped as Classic's sidebar knows them, rooms
// put away, archived rooms and bots on holiday each brought back from the card, and a search once there are many.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => render("div", { class: "v-dialog" }, slots.default?.()) }) };
});
// The attic's search on the server (chatsApi.archived with `q`): what it was asked, and what it answers.
const atticSearch = vi.hoisted(() => ({ asked: [], answer: { chats: [], next: null } }));
vi.mock("../../src/components/mercbot/chatsApi.js", async (importOriginal) => {
  const { chatsApi } = await importOriginal();
  return { chatsApi: { ...chatsApi, archived: async (query) => { atticSearch.asked.push(query); if (atticSearch.answer instanceof Error) throw atticSearch.answer; return atticSearch.answer; } } };
});
const { default: MercbotRoomPicker } = await import("../../src/components/mercbot/MercbotRoomPicker.vue");

const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true });
const room = (id, title, extra = {}) => ({ id, title, lastActivityAt: `2026-12-${String(10 + Number(id) % 10).padStart(2, "0")}`, ...extra });
const bot = (id, name, extra = {}) => ({ id, name, color: "Blue", shape: "round", ...extra });
const shown = ({ sections }) => Object.fromEntries(sections.map((section) => [section.key, section.places.map((place) => `${place.title} → ${place.go}${place.restore ? ` (${place.restore})` : ""}`)]));

// A home with something in every section: Kitchen open, Garden put away, Old shop archived (made by the person),
// Bakery archived by someone else, Launch a public room the person isn't in, Chef a bot with a den, Penny one without,
// Ada a person with a quiet corner, Bob one without, Scout a bot on holiday the person may resume, Rex one they may not.
const home = {
  me: "1",
  openId: "10",
  chats: [
    room("10", "Kitchen"),
    room("11", "Everyone", { everyone: true, pinned: true }),
    room("12", "Plans", { lastActivityAt: "2026-12-20" }),
    room("13", "Garden", { hidden: true }),
    room("14", "Old shop", { archivedAt: "2026-12-02", madeBy: "1" }),
    room("15", "Bakery", { archivedAt: "2026-12-03", madeBy: "2" }),
    room("16", "Peeked", { visiting: true }),
    { id: "20", directBotId: "7", lastActivityAt: "2026-12-19" },
    { id: "21", directPerson: { userId: "2", name: "Ada" }, lastActivityAt: "2026-12-18" }
  ],
  publicRooms: [room("16", "Peeked"), room("17", "Launch"), room("12", "Plans")],
  bots: [bot("7", "Chef"), bot("8", "Penny"), bot("6", "Mercbot", { isMain: true }), bot("9", "Scout", { archivedAt: "2026-12-01", canArchive: true }), bot("5", "Rex", { archivedAt: "2026-12-01" })],
  people: [{ id: "1", name: "Me" }, { id: "3", name: "Bob" }, { id: "2", name: "Ada" }]
};

describe("Go to a room's sections", () => {
  it("groups every place the person can go, leaving the open room out, with how each comes back", () => {
    expect(shown(roomPickerSections(home))).toEqual({
      rooms: ["Everyone → 11", "Plans → 12"],
      "drop-in": ["Launch → 17", "Peeked → 16"],
      bots: ["Mercbot → bot:6", "Chef → 20", "Penny → bot:8"],
      corners: ["Ada → 21", "Bob → person:3"],
      hidden: ["Garden → 13 (show)"],
      attic: ["Bakery → 15", "Old shop → 14 (unarchiveChat)"],
      holiday: ["Rex → ", "Scout →  (unarchiveBot)"]
    });
  });

  it("lets a home's owner or admin bring back any archived room", () => {
    const attic = roomPickerSections({ ...home, manages: true }).sections.find((section) => section.key === "attic");
    expect(attic.places.map((place) => place.restore)).toEqual(["unarchiveChat", "unarchiveChat"]);
  });

  it("leaves out empty sections, and the den of the bot whose chat is open", () => {
    const { sections } = roomPickerSections({ chats: [{ id: "20", directBotId: "7" }, room("12", "Plans")], bots: [bot("7", "Chef")], openId: "20" });
    expect(sections.map((section) => [section.key, section.places.map((place) => place.title)])).toEqual([["rooms", ["Plans"]]]);
  });

  it("is searchable past twelve places, finding them by name in any case", () => {
    const chats = Array.from({ length: SEARCH_ABOVE + 1 }, (_unused, at) => room(String(30 + at), at === 4 ? "Kitchen Garden" : `Room ${at}`));
    const few = roomPickerSections({ chats: chats.slice(1) });
    const many = roomPickerSections({ chats, query: "  garden " });
    expect([few.searchable, many.searchable, many.count, shown(many)]).toEqual([false, true, 13, { rooms: ["Kitchen Garden → 34"] }]);
  });
});

async function rendered(props) {
  const app = createSSRApp({ render: () => h(MercbotRoomPicker, { modelValue: true, ...props }) });
  app.use(vuetify());
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "").replaceAll("&#39;", "'");
}
const words = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

describe("Go to a room's card", () => {
  it("shows each section's places, rooms as their places' pictures and bots as their faces, with what brings them back", async () => {
    const html = await rendered({ places: home });
    const titles = [...html.matchAll(/mb-room-picker__title">([^<]*)</gu)].map((match) => match[1]);
    expect(titles).toEqual(["Your rooms", "Rooms you can drop into", "Your bots", "Quiet corners", "Put away", "The attic", "Bots on holiday"]);
    expect([(html.match(/class="mb-scene-thumb"/gu) || []).length, (html.match(/mb-room-picker__face/gu) || []).length]).toEqual([9, 5]);
    expect([...html.matchAll(/mb-set-pill[^"]*mb-room-picker__restore[^>]*>(.*?)<\/button>/gu)].map((match) => words(match[1]))).toEqual(["Show again", "Bring back", "Resume"]);
  });

  it("has a search field once there are more than twelve places", async () => {
    const chats = Array.from({ length: SEARCH_ABOVE + 1 }, (_unused, at) => room(String(30 + at), `Room ${at}`));
    const field = async (rooms) => (await rendered({ places: { chats: rooms } })).includes('aria-label="Find a place by name"');
    expect([await field(chats.slice(1)), await field(chats)]).toEqual([false, true]);
  });

  it("says there are no other rooms yet, and how to get one", async () => {
    expect(words(await rendered({ places: {} }))).toContain("No other rooms yet. Ask me to start one!");
  });
});

describe("Go to a room's choices", () => {
  const mount = (emitted) => bareMount(MercbotRoomPicker, {
    modelValue: true,
    places: home,
    "onUpdate:modelValue": (value) => emitted.push(["open", value]),
    onPick: (id) => emitted.push(["pick", id]),
    onCommand: (command) => emitted.push(["command", command])
  }, [vuetify()]);
  const place = (setup, key, title) => setup.built.sections.find((section) => section.key === key).places.find((found) => found.title === title);

  it("goes to a picked place and closes", () => {
    const emitted = [];
    const { setup, unmount } = mount(emitted);
    setup.pick(place(setup, "bots", "Penny"));
    expect(emitted).toEqual([["open", false], ["pick", "bot:8"]]);
    unmount();
  });

  it("shows a room put away again at once, staying open", () => {
    const emitted = [];
    const { setup, unmount } = mount(emitted);
    setup.restore(place(setup, "hidden", "Garden"));
    expect([emitted, setup.asking]).toEqual([[["command", { name: "show", args: { chatId: "13" } }]], null]);
    unmount();
  });

  it("asks first, as a card that isn't a danger, before bringing back an archived room or resuming a bot", () => {
    const emitted = [];
    const { setup, unmount } = mount(emitted);
    setup.restore(place(setup, "attic", "Old shop"));
    const asked = [emitted.length, setup.question.title, setup.question.confirmLabel];
    setup.confirmRestore();
    setup.restore(place(setup, "holiday", "Scout"));
    asked.push(setup.question.title);
    setup.confirmRestore();
    expect([asked, emitted]).toEqual([
      [0, "Bring Old shop back?", "Bring back", "Resume Scout?"],
      [["command", { name: "unarchiveChat", args: { chatId: "14" } }], ["command", { name: "unarchiveBot", args: { botId: "9" } }]]
    ]);
    unmount();
  });
});

describe("Go to a room's search of the attic", () => {
  // The attic read so far is its first page (Old shop, Bakery); Old shed, archived long ago, is further on.
  const OLD_SHED = { id: "40", title: "Old shed", archivedAt: "2026-11-01", madeBy: "1", place: {} };
  async function searched(atticMore, answer = { chats: [OLD_SHED], next: null }) {
    vi.useFakeTimers();
    atticSearch.asked = [];
    atticSearch.answer = answer;
    const { setup, unmount } = bareMount(MercbotRoomPicker, { modelValue: true, places: home, atticMore }, [vuetify()]);
    setup.query = "old";
    await vi.advanceTimersByTimeAsync(150);
    vi.useRealTimers();
    const attic = setup.built.sections.find((section) => section.key === "attic")?.places.map((place) => place.title) || [];
    const problem = setup.atticProblem;
    unmount();
    return { asked: atticSearch.asked, attic, problem };
  }

  it("asks the server for the archived rooms named so while more of the attic is unread, and shows one beyond the pages read", async () => {
    expect(await searched(true)).toEqual({ asked: [{ q: "old" }], attic: ["Old shop", "Old shed"], problem: "" });
  });

  it("asks nothing once the whole attic is read, searching it as it is", async () => {
    expect(await searched(false)).toEqual({ asked: [], attic: ["Old shop"], problem: "" });
  });

  it("says so when the server's search of the attic fails, keeping the rooms read", async () => {
    expect(await searched(true, new Error("offline"))).toEqual({
      asked: [{ q: "old" }], attic: ["Old shop"], problem: "The attic couldn't be searched just now. Try again."
    });
  });
});
