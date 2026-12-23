import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { stubGlobalForFile } from "./fileGlobals.js";
import { nextTurn } from "./settle.js";

// The ready-made Address books part (D-249): it reads the address books of the home's Google and Outlook accounts
// through the contacts layer, groups them by account, says how many each holds and how a linked one's reading stands,
// links one with its switch and reads on, page by page, until the whole book is in, stops one, and offers to connect a
// provider it can't reach. The app's screen runtime is a stand-in answering the part's asks.
const opened = vi.hoisted(() => []);
// Connect opens Connect apps on the provider, where its account is added or signed in: the home's page with
// ?connect=<app>, which the shell opens it by. The sign-in page alone can't add an account, and a CalDAV account or a
// feed is typed in, never signed in to.
vi.mock("vue-router", () => ({ useRouter: () => ({ push: (to) => opened.push(["connect", to.query?.connect, to.path]) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
const { default: AppAddressBooks } = await import("../../src/components/apps/AppAddressBooks.vue");
// The part reads again when its window regains focus (back from connecting an account), as a page would: a window
// stood in once the part's modules are in, which read none as they load.
stubGlobalForFile("window", new EventTarget());

// Now, on a clock the tests hold: "Synced 2 min ago" is read against it, never against the host's own clock, which moves
// on between the file's load and its checks.
const NOW = new Date("2026-12-06T09:00:00Z");
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60000).toISOString();
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});

const ALL = { provider: "Google", account: "Google Contacts: pat@example.com", id: "contactGroups/myContacts", name: "My Contacts", count: 1204, primary: true, linked: null, status: null };
const WORK = { provider: "Google", account: "Google Contacts: pat@example.com", id: "contactGroups/work", name: "Work", count: 12, primary: false, linked: null, status: null };
const OUTLOOK = {
  provider: "Outlook",
  account: "Outlook: pat@work.example",
  id: "contacts",
  name: "Contacts",
  count: null,
  primary: true,
  linked: "4",
  status: { synced: ago(2), problem: "", contactsIn: 310, reading: false }
};

/** The part on a screen whose runtime answers `available` with `listed()` and `sync` with `synced()`, every ask kept. */
async function part({ listed, synced = () => ({ done: true }), linked = () => ({ id: "9", done: true }), version = "live" }) {
  const asked = [];
  const answers = { available: listed, sync: synced, link: linked, unlink: () => true, newContacts: () => ({ newContacts: "4" }) };
  const runtime = {
    version,
    evaluate: (value) => value,
    loadAll: vi.fn(async () => {}),
    addressBooks: vi.fn(async (path, op, input) => {
      asked.push([path, op, input]);
      return answers[op](input);
    })
  };
  const mounted = bareMountChild(AppAddressBooks, () => ({ node: { type: "address_books", title: "Your address books" }, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });
  await nextTurn();
  return { state: mounted.state, asked, runtime, unmount: mounted.unmount };
}

describe("the Address books part", () => {
  it("shows each account's books with how many each holds, and a linked one's reading", async () => {
    const { state, asked, unmount } = await part({ listed: () => ({ books: [ALL, WORK, OUTLOOK], problems: [] }) });
    expect(asked).toEqual([["content/0", "available", undefined]]);
    expect(state().accounts.map((group) => [group.provider, group.books.map((book) => book.name)])).toEqual([["Google", ["My Contacts", "Work"]], ["Outlook", ["Contacts"]]]);
    expect(state().statusOf(ALL)).toEqual({ text: "1,204 contacts", tone: "" });
    expect(state().statusOf(OUTLOOK)).toEqual({ text: "Synced 2 min ago · 310 contacts", tone: "" });
    expect(state().statusOf({ ...ALL, linked: "3", status: { synced: null, problem: "", contactsIn: 150, reading: true } })).toEqual({ text: "Reading contacts… 150 of 1,204", tone: "", busy: true });
    expect(state().statusOf({ ...OUTLOOK, status: { ...OUTLOOK.status, problem: "Reading Outlook contacts failed: signed out." } })).toEqual({
      text: "Reading Outlook contacts failed: signed out.", tone: "error"
    });
    unmount();
  });

  it("links a book and reads on until it's all in, then stops one with its switch", async () => {
    let books = [ALL, OUTLOOK];
    let left = 2;
    const { state, asked, runtime, unmount } = await part({
      listed: () => ({ books, problems: [] }),
      linked: () => ({ id: "9", done: false, changed: 150, total: 150 }),
      synced: () => ({ done: (left -= 1) === 0 })
    });
    books = [{ ...ALL, linked: "9" }, OUTLOOK];
    await state().toggle(ALL, true);
    // The book reads on after the switch is free again (layerPart.js useLayerReads).
    await nextTurn();
    expect(asked.filter(([, op]) => op !== "available")).toEqual([
      ["content/0", "link", { provider: "Google", account: "Google Contacts: pat@example.com", id: "contactGroups/myContacts", name: "My Contacts" }],
      ["content/0", "sync", { id: "9" }],
      ["content/0", "sync", { id: "9" }]
    ]);
    expect(runtime.loadAll).toHaveBeenCalledWith({ quiet: true });
    await state().toggle(OUTLOOK, false);
    expect(asked.at(-2)).toEqual(["content/0", "unlink", { id: "4" }]);
    unmount();
  });

  it("draws each row as an app's list item of its lines: its name, its count or sync, then its progress or New contacts line", async () => {
    const { state, unmount } = await part({ listed: () => ({ books: [ALL, WORK, OUTLOOK], problems: [] }) });
    expect(state().linesOf({ ...WORK, count: null })).toBe("one");
    expect(state().linesOf(WORK)).toBe("two");
    expect(state().linesOf(OUTLOOK)).toBe("three");
    expect(state().linesOf({ ...ALL, linked: "3", status: { synced: null, problem: "", contactsIn: 150, reading: true } })).toBe("three");
    expect(state().linesOf({ ...OUTLOOK, status: { ...OUTLOOK.status, problem: "Outlook signed out." } })).toBe("two");
    unmount();
  });

  it("puts new contacts in a linked book with its button, and reads again", async () => {
    const linked = { ...OUTLOOK };
    const { state, asked, unmount } = await part({ listed: () => ({ books: [linked], problems: [] }) });
    await state().newContactsTo(linked);
    expect(asked.slice(1, 3)).toEqual([["content/0", "newContacts", { id: "4" }], ["content/0", "available", undefined]]);
    unmount();
  });

  it("reads again when its window regains focus, and takes a row's second press while its first is on its way as nothing", async () => {
    let release = () => {};
    const { state, asked, unmount } = await part({ listed: () => ({ books: [WORK], problems: [] }), linked: () => new Promise((resolve) => { release = () => resolve({ id: "9", done: true }); }) });
    window.dispatchEvent(new Event("focus"));
    await nextTurn();
    expect(asked.filter(([, op]) => op === "available")).toHaveLength(2);
    const first = state().toggle(WORK, true);
    await nextTurn();
    await state().toggle(WORK, true);
    await state().newContactsTo(WORK);
    expect(asked.filter(([, op]) => op === "link" || op === "newContacts")).toHaveLength(1);
    release();
    await first;
    expect(state().pending.size).toBe(0);
    unmount();
  });

  it("reads on a book it finds still being read when it opens", async () => {
    const reading = { ...WORK, linked: "7", status: { synced: null, problem: "", contactsIn: 5, reading: true } };
    const { asked, unmount } = await part({ listed: () => ({ books: [reading], problems: [] }) });
    expect(asked.map(([, op, input]) => [op, input])).toEqual([["available", undefined], ["sync", { id: "7" }], ["available", undefined]]);
    unmount();
  });

  it("shows a CardDAV account's address books, and connects CardDAV when it can't be reached", async () => {
    const book = { ...WORK, provider: "CardDAV", account: "CardDAV: pat at dav.example", id: "https://dav.example/cal/pat/contacts/" };
    const { state, unmount } = await part({ listed: () => ({ books: [book], problems: [{ provider: "CardDAV", problem: "CardDAV isn't connected" }] }) });
    expect(state().accounts.map((group) => [group.provider, group.account])).toEqual([["CardDAV", "CardDAV: pat at dav.example"]]);
    state().connect("CardDAV");
    expect(opened.at(-1)).toEqual(["connect", "carddav", "/w/home/"]);
    unmount();
  });

  it("names a provider it can't reach, with the way to connect it", async () => {
    const { state, unmount } = await part({ listed: () => ({ books: [], problems: [{ provider: "Outlook", problem: "There's no connected contacts account." }] }) });
    state().connect("Outlook");
    expect(opened.at(-1)).toEqual(["connect", "outlook", "/w/home/"]);
    unmount();
  });

  it("asks nothing on a draft", async () => {
    const draft = await part({ listed: () => ({ books: [], problems: [] }), version: "draft" });
    expect(draft.asked).toEqual([]);
    draft.unmount();
  });

  // D-15: another sync holds the book (the schedule's turn, on another server), so this one read nothing: the part stops
  // reading on, never asking again and again while the other reads it.
  it("stops reading on a book another sync is reading, after the one ask", async () => {
    const reading = { ...WORK, linked: "7", status: { synced: null, problem: "", contactsIn: 5, reading: true } };
    const { asked, unmount } = await part({ listed: () => ({ books: [reading], problems: [] }), synced: () => ({ changed: 0, done: false, total: 5, busy: true }) });
    await nextTurn();
    expect(asked.map(([, op]) => op)).toEqual(["available", "sync", "available"]);
    unmount();
  });

  // Each read-on step answers how many contacts are in (`total`): the row shows it, and the list of books (every
  // provider's, asked of each) is read again once, when the reading stops, never once a page.
  it("reads a book on showing each page's count, and asks for the list of books once when it stops, for 40 pages as for 2", async () => {
    const reading = { ...WORK, linked: "7", count: 2000, status: { synced: null, problem: "", contactsIn: 0, reading: true } };
    const readOn = async (pages, holdAt = 0) => {
      let step = 0;
      let release = () => {};
      const held = new Promise((resolve) => { release = resolve; });
      const synced = async () => {
        step += 1;
        if (step === holdAt) await held;
        return { changed: 50, done: step >= pages, total: step * 50 };
      };
      return { ...(await part({ listed: () => ({ books: [reading], problems: [] }), synced })), release };
    };
    const lists = (asked) => asked.filter(([, op]) => op === "available").length;
    const few = await readOn(2);
    await nextTurn();
    const many = await readOn(40, 3);
    expect(many.state().statusOf(many.state().accounts[0].books[0])).toEqual({ text: "Reading contacts… 100 of 2,000", tone: "", busy: true });
    many.release();
    await nextTurn();
    expect([few.asked.filter(([, op]) => op === "sync").length, many.asked.filter(([, op]) => op === "sync").length]).toEqual([2, 40]);
    expect([lists(few.asked), lists(many.asked)]).toEqual([2, 2]);
    few.unmount();
    many.unmount();
  });

  it("reads a book on at most fifty pages a visit, and stops when the part closes", async () => {
    const reading = { provider: "Google", account: "pat@example.com", id: "contactGroups/myContacts", name: "My Contacts", count: 9000, primary: true, linked: "4",
      status: { synced: null, problem: "", contactsIn: 0, reading: true, newContacts: false } };
    const endless = await part({ listed: () => ({ books: [reading], problems: [] }), synced: () => ({ done: false }) });
    await nextTurn();
    expect(endless.asked.filter(([, op]) => op === "sync").length).toBe(50);
    endless.unmount();
    const closed = await part({ listed: () => ({ books: [reading], problems: [] }), synced: () => ({ done: false }) });
    closed.unmount();
    const before = closed.asked.filter(([, op]) => op === "sync").length;
    await nextTurn();
    expect(closed.asked.filter(([, op]) => op === "sync").length).toBe(before);
  });
});

describe("the Address books part's switches", () => {
  it("each names the book as its row does, and its account; a linked one, read or still reading, unlinks", async () => {
    const reading = { ...ALL, linked: "4", status: { synced: null, problem: "", contactsIn: 10, reading: true, newContacts: false } };
    const { state, unmount } = await part({ listed: () => ({ books: [ALL, WORK], problems: [] }) });
    expect([state().labelOf(ALL), state().labelOf(WORK), state().labelOf(reading)]).toEqual([
      "Link All contacts, Google Contacts: pat@example.com",
      "Link Work, Google Contacts: pat@example.com",
      "Unlink All contacts, Google Contacts: pat@example.com"
    ]);
    unmount();
  });
});
