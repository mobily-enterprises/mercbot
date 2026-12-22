import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { bareMount, bareMountChild } from "./bareMount.js";
import { DOOR_TINTS, STILL_AFTER_MS, RETURN_DOOR_MS, doorName, doorTint, doorsFor, keptOrder, returnDoorAfter } from "../../src/components/mercbot/doorRow.js";
import { nextWaiting } from "../../src/components/mercbot/waitingMarks.js";

// Doors under Mercbot (amazing mode, plan item 11, P19): the three rooms the person most likely wants, then All rooms,
// one tap each; each named with its marks, a studio tinted so neighbours differ; the order holds still under the thumb;
// after a move from one room to another, the room left parks as a return door for 30 seconds.
const { default: MercbotDoorRow } = await import("../../src/components/mercbot/MercbotDoorRow.vue");
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");

const ME = "7";
const MAIN = "1";
const room = (id, title, extra = {}) => ({
  id, title, kind: "public", place: {}, people: [], bots: [], lastActivityAt: `2026-12-2${id % 10}T10:00:00Z`, ...extra
});

describe("which doors show, and in what order", () => {
  const chats = [
    { id: "1", directBotId: MAIN, place: {}, bots: [{ botId: MAIN, name: "Mercbot" }], lastActivityAt: "2026-12-29T10:00:00Z" },
    room("2", "Rome trip", { unread: true, latest: { id: "20", authorUserId: "8", preview: "hi" } }),
    room("3", "Launch party", { mentioned: true, unread: true, latest: { id: "30", authorUserId: "8", body: { mentionedPeople: [{ id: ME }] } } }),
    room("4", "Accounts", { latest: { id: "40", kind: "choice", authorBotId: "5", body: { for: { id: ME }, question: "Pay?" } } }),
    room("5", "Garden club"),
    room("6", "Old stuff", { archivedAt: "2026-12-01T00:00:00Z", unread: true }),
    room("8", "Put away", { hidden: true, unread: true })
  ];

  it("puts what calls first, then a card waiting, a mention, unread, then the most recent, never Mercbot's own chat", () => {
    let marks = nextWaiting({}, chats, { me: ME, live: false });
    // Launch party's mention is called; Accounts' card waits (it was dismissed: a mark, not a call).
    marks = { ...marks, 4: { ...marks[4], state: "dismissed" } };
    const doors = doorsFor({ chats, marks, me: ME, mainBotId: MAIN, openId: "1" });
    expect(doors.map((door) => door.title)).toEqual(["Launch party", "Accounts", "Rome trip", "Garden club"]);
    expect(doors.map((door) => door.mark)).toEqual(["mention", "card", "unread", ""]);
  });

  it("shows none until the home's main bot is known, so his own chat never stands as a door before he shows", () => {
    const loading = doorsFor({ chats, marks: {}, me: ME, mainBotId: null, openId: "" });
    const known = doorsFor({ chats, marks: {}, me: ME, mainBotId: MAIN, openId: "" });
    expect([loading, known.map((door) => door.id).includes("1")]).toEqual([[], false]);
  });

  it("leaves out the room open, archived rooms and rooms put away", () => {
    const doors = doorsFor({ chats, marks: {}, me: ME, mainBotId: MAIN, openId: "5" });
    expect(doors.map((door) => door.id)).not.toContain("5");
    expect(doors.map((door) => door.id)).not.toContain("6");
    expect(doors.map((door) => door.id)).not.toContain("8");
  });

  it("names each door with its marks, as a screen reader says it", () => {
    const marks = nextWaiting({}, chats, { me: ME, live: false });
    const doors = doorsFor({ chats, marks, me: ME, mainBotId: MAIN, openId: "1" });
    expect(doors.find((door) => door.id === "3").name).toBe("Launch party, calling you, 1 mention");
    expect(doors.find((door) => door.id === "4").name).toBe("Accounts, waiting for you");
    expect(doors.find((door) => door.id === "2").name).toBe("Rome trip, unread");
    expect(doors.find((door) => door.id === "5").name).toBe("Garden club");
    expect(doorName("Rome trip", { mentions: 2, waitingCards: 1, unread: true, state: "dismissed" })).toBe("Rome trip, 2 mentions, waiting for you");
  });

  it("draws a quiet corner as its scene and a den as its bot", () => {
    const more = [
      { id: "11", directPerson: { userId: "8", name: "Anna" }, place: {}, lastActivityAt: "2026-12-29T09:00:00Z" },
      { id: "12", directBotId: "5", place: {}, bots: [{ botId: "5", name: "Penny", color: "#123456", shape: "blob" }], lastActivityAt: "2026-12-29T08:00:00Z" }
    ];
    const [corner, den] = doorsFor({ chats: more, marks: {}, me: ME, mainBotId: MAIN, openId: "" });
    expect([corner.scene, corner.title, corner.bot]).toEqual(["quiet", "Anna", null]);
    expect([den.scene, den.title, den.bot?.name]).toEqual(["", "Penny", "Penny"]);
  });
});

describe("tints", () => {
  it("tints a studio from its id, one of six, so neighbouring doors differ; other scenes keep their colours", () => {
    const tints = ["2", "3", "4", "5", "6", "9"].map(doorTint);
    expect(tints.every((tint) => DOOR_TINTS.includes(tint))).toBe(true);
    expect(new Set(tints).size).toBeGreaterThan(3);
    expect(doorTint("2")).toBe(doorTint("2"));
    const doors = doorsFor({ chats: [room("2", "Kitchen"), room("3", "Planning")], marks: {}, me: ME, mainBotId: MAIN, openId: "" });
    const [kitchen, studio] = ["2", "3"].map((id) => doors.find((door) => door.id === id));
    expect(kitchen.tint).toBe(0);
    expect(studio.tint).toBe(doorTint("3"));
  });
});

describe("the order holds still under the thumb", () => {
  const door = (id) => ({ id, title: id });
  it("keeps the doors touched where they were, a door gone replaced by the next", () => {
    expect(keptOrder([door("c"), door("a"), door("b")], null).map((each) => each.id)).toEqual(["c", "a", "b"]);
    expect(keptOrder([door("c"), door("a"), door("b"), door("d")], ["a", "b", "d"]).map((each) => each.id)).toEqual(["a", "b", "d"]);
    expect(keptOrder([door("c"), door("a"), door("d")], ["a", "b", "d"]).map((each) => each.id)).toEqual(["a", "c", "d"]);
  });
});

describe("the door row", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const doors = (ids) => ids.map((id) => ({ id, title: `Room ${id}`, name: `Room ${id}`, scene: "studio", bot: null, mark: "", tint: 0 }));

  it("shows three doors and freezes their order from the first touch until 1.5 s after the last", async () => {
    const props = reactive({ doors: doors(["a", "b", "c", "d"]) });
    const row = bareMountChild(MercbotDoorRow, () => props);
    expect(row.state().shown.map((each) => each.id)).toEqual(["a", "b", "c"]);
    row.state().touched();
    props.doors = doors(["d", "c", "b", "a"]);
    await nextTick();
    expect(row.state().shown.map((each) => each.id)).toEqual(["a", "b", "c"]);
    row.state().released();
    vi.advanceTimersByTime(STILL_AFTER_MS - 1);
    row.state().touched();
    row.state().released();
    vi.advanceTimersByTime(STILL_AFTER_MS - 1);
    expect(row.state().shown.map((each) => each.id)).toEqual(["a", "b", "c"]);
    vi.advanceTimersByTime(1);
    expect(row.state().shown.map((each) => each.id)).toEqual(["d", "c", "b"]);
    row.unmount();
  });

  it("goes into a room in one tap, and All rooms opens Go to a room", () => {
    const acts = [];
    const { setup, unmount } = bareMount(MercbotDoorRow, { doors: doors(["a"]), onAct: (picked) => acts.push(picked) });
    setup.went({ thing: "door", action: "goto", place: { to: { id: "a" } } });
    setup.allRooms();
    expect(acts).toEqual([{ thing: "door", action: "goto", place: { to: { id: "a" } } }, "rooms"]);
    unmount();
  });
});

describe("the return door", () => {
  it("parks the room left after a move from a room to another room, never after leaving Mercbot's chat", () => {
    expect(returnDoorAfter({ id: "2", title: "Rome trip" }, { id: "3" })).toEqual({ id: "2", title: "Rome trip" });
    expect(returnDoorAfter(null, { id: "3" })).toBe(null);
    expect(returnDoorAfter({ id: "2", title: "Rome trip" }, null)).toBe(null);
    expect(returnDoorAfter({ id: "2", title: "Rome trip" }, { id: "2" })).toBe(null);
  });

  describe("in the header", () => {
    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false }) });
      vi.stubGlobal("document", { hidden: true, querySelector: () => null });
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it("shows for 30 seconds", async () => {
      const BOT = { id: MAIN, name: "Mercbot" };
      const props = reactive({ bot: BOT, room: { id: "2", title: "Rome trip", people: [], bots: [] }, roomTitle: "Rome trip" });
      const header = bareMountChild(MercbotAmazingHeader, () => props);
      expect(header.state().returnDoor).toBe(null);
      props.room = { id: "3", title: "Launch party", people: [], bots: [] };
      props.roomTitle = "Launch party";
      await nextTick();
      expect(header.state().returnDoor).toEqual({ id: "2", title: "Rome trip" });
      vi.advanceTimersByTime(RETURN_DOOR_MS);
      expect(header.state().returnDoor).toBe(null);
      header.unmount();
    });

    it("goes back through it as a door does, and goes as the person moves on", async () => {
      const acts = [];
      const props = reactive({ bot: { id: MAIN, name: "Mercbot" }, room: { id: "2", people: [], bots: [] }, roomTitle: "Rome trip", onAct: (picked) => acts.push(picked) });
      const header = bareMountChild(MercbotAmazingHeader, () => props);
      props.room = { id: "3", people: [], bots: [] };
      await nextTick();
      header.state().goBack();
      expect(acts).toEqual([{ thing: "door", action: "goto", place: { to: { id: "2", title: "Rome trip" } } }]);
      props.room = null;
      await nextTick();
      expect(header.state().returnDoor).toBe(null);
      header.unmount();
    });
  });
});
