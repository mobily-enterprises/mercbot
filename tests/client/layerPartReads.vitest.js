import { defineComponent, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { keeperOf, useLayerReads } from "../../src/components/apps/layerPart.js";
import { nextTurn } from "./settle.js";

// What the Calendars and Address books parts share (layerPart.js, D-246, D-249), at its own level: the part's reads of
// its layer (useLayerReads) and who keeps a linked row (keeperOf). A linked book still being read is read on a page at
// a time, each page's count shown on its own row only, until a page says it's done, refused or held by another sync,
// then the list is read once more; asked twice for one book it reads it once. Back from another window it reads again
// only once it has read. The layer is a stand-in that answers `available` and `sync` and notes each ask.
const PEOPLE = [{ id: "7", name: "Pat" }, { id: "9", name: "Bo" }];

// The part reads again when its window regains focus, as a page would: each test has a window of its own.
beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
});

/** useLayerReads mounted as a part's setup has it, its layer answering `available()` and `sync(input, count)`. */
function reads({ available, sync = () => ({ done: true }) }) {
  const asked = [];
  let syncs = 0;
  const ask = async (op, input) => {
    asked.push(input === undefined ? [op] : [op, input]);
    return op === "available" ? available() : sync(input, (syncs += 1));
  };
  const part = bareMount(defineComponent({ setup: () => useLayerReads(ask, ref(true)), render: () => null }));
  return { asked, part: part.setup, unmount: part.unmount };
}

const book = (linked, contactsIn) => ({ provider: "Google", account: "pat@example.com", id: `book-${linked}`, name: `Book ${linked}`, linked, status: { synced: null, problem: "", contactsIn, reading: true } });

describe("a linked book being read on", () => {
  it("stops at the page whose sync is refused, and reads the list once more", async () => {
    const { asked, part, unmount } = reads({ available: () => ({ books: [book("7", 0)], problems: [] }), sync: () => ({ done: false, problem: "Google signed out.", total: 50 }) });
    await part.read();
    await part.readOn("7");
    expect(asked).toEqual([["available"], ["sync", { id: "7" }], ["available"]]);
    unmount();
  });

  it("shows each page's count on its own book's row only", async () => {
    let release = () => {};
    const held = new Promise((resolve) => { release = resolve; });
    const { part, unmount } = reads({
      available: () => ({ books: [book("7", 0), book("8", 20)], problems: [] }),
      sync: async (_input, count) => {
        if (count === 2) await held;
        return { done: count === 2, total: 50 * count };
      }
    });
    await part.read();
    const reading = part.readOn("7");
    await nextTurn();
    expect(part.answer.books.map((entry) => [entry.linked, entry.status.contactsIn])).toEqual([["7", 50], ["8", 20]]);
    release();
    await reading;
    unmount();
  });

  it("asked again for a book it is still reading, reads it once", async () => {
    let left = 3;
    const { asked, part, unmount } = reads({ available: () => ({ books: [book("7", 0)], problems: [] }), sync: () => ({ done: (left -= 1) === 0, total: 10 }) });
    await part.read();
    await Promise.all([part.readOn("7"), part.readOn("7")]);
    expect(asked.filter(([op]) => op === "sync")).toEqual([["sync", { id: "7" }], ["sync", { id: "7" }], ["sync", { id: "7" }]]);
    unmount();
  });
});

describe("a part back from another window", () => {
  it("reads again only once it has read: one whose first read failed waits for Try again", async () => {
    let answer = null;
    const { asked, part, unmount } = reads({ available: () => answer });
    await part.read();
    window.dispatchEvent(new Event("focus"));
    await nextTurn();
    const before = asked.length;
    answer = { books: [], problems: [] };
    await part.retry();
    window.dispatchEvent(new Event("focus"));
    await nextTurn();
    expect([before, asked.length, part.failed]).toEqual([1, 3, false]);
    unmount();
  });
});

describe("who keeps a linked calendar or book, as its row says it", () => {
  it("says nothing of one the person linked themselves", () => {
    expect(keeperOf({ linkedBy: "7", byYou: true, yours: true }, PEOPLE, "events")).toEqual({ mine: true, words: "" });
  });

  it("names who linked one an owner or admin may change too", () => {
    expect(keeperOf({ linkedBy: "9", byYou: false, yours: true }, PEOPLE, "contacts")).toEqual({ mine: true, words: "Linked by Bo" });
  });

  it("calls one linked by someone no longer in the home someone else, and only theirs or an owner's or admin's to change", () => {
    expect(keeperOf({ linkedBy: "12", byYou: false, yours: false }, PEOPLE, "events")).toEqual({
      mine: false, words: "Linked by someone else: only they, or an owner or admin, can unlink it or choose it for new events."
    });
  });

  it("leaves one the server says nothing of who keeps it free to change", () => {
    expect([keeperOf(null, PEOPLE, "events"), keeperOf({ synced: null }, PEOPLE, "events")]).toEqual([{ mine: true, words: "" }, { mine: true, words: "" }]);
  });
});
