import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// Who the person is at an app connected with the home's credentials (D-93), as Connect apps shows it: while it's read,
// the place holds the shape of its line; read, it says who they are; refused, it says the server's own sentence, and on
// a failure on the way Mercbot's, each with Try again in place of the line that never came. The app's routes are
// stand-ins: `answer` is what reading who the person is gives (a promise), `refusal` what it throws.
// `people` is what reading the home's people gives (`more` how many past them aren't checked), `users` what a search
// finds, and `searches` the searches sent.
const read = vi.hoisted(() => ({ answer: null, refusal: null, people: [], more: 0, users: [], searches: [] }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    appPerson: () => (read.refusal ? Promise.reject(read.refusal) : read.answer),
    appPeople: async () => ({ people: read.people, more: read.more }),
    appUsers: async (accountId, words) => {
      read.searches.push([accountId, words]);
      return { users: read.users };
    }
  }
}));
const { default: MercbotAppPeople } = await import("../../src/components/mercbot/MercbotAppPeople.vue");

const PLUGIN = { id: "p1", name: "Basecamp" };
const PROPS = { plugin: PLUGIN, account: { id: "a1", label: "Work" } };
/** The section once it has read who the person is: `answer` is what that read gives, `refusal` what it throws. */
async function shown({ answer = new Promise(() => {}), refusal = null } = {}) {
  Object.assign(read, { answer, refusal });
  return rendered(MercbotAppPeople, PROPS, (section) => section.load().catch(() => {}));
}

beforeEach(() => Object.assign(read, { people: [], more: 0, users: [], searches: [] }));

describe("who you are in a connected account", () => {
  it("holds the line's shape while it's read, saying nothing yet", async () => {
    Object.assign(read, { answer: new Promise(() => {}), refusal: null });
    const { html, text } = await rendered(MercbotAppPeople, PROPS);
    expect(html).toContain("v-skeleton-loader");
    expect(text).toBe("Who you are in Basecamp");
  });

  it("says the server's refusal, with Try again, in place of the line", async () => {
    const { text } = await shown({ refusal: Object.assign(new Error("Basecamp refused the home's credentials. Connect it again in Connect accounts."), { status: 409, code: "integrations_credentials_refused" }) });
    expect(text).toBe("Who you are in Basecamp Basecamp refused the home's credentials. Connect it again in Connect accounts. Try again");
  });

  it("says it couldn't read who you are, with Try again, when the request failed on the way", async () => {
    const { text } = await shown({ refusal: Object.assign(new Error("Failed to fetch"), { status: 0 }) });
    expect(text).toBe("Who you are in Basecamp Couldn't read who you are in Basecamp. Couldn't reach Mercbot. Check your connection and try again. Try again");
  });
});

// Who each of the home's people is at the app, as an owner or admin sees them (D-93): one person of each kind.
const PEOPLE = [
  { id: "u1", name: "Anna", via: "email", appUser: { name: "Anna Rossi" } },
  { id: "u2", name: "Bruno", via: "picked", appUser: { name: "Bruno Bianchi" } },
  { id: "u3", name: "Carla", taken: "Carla Conti" },
  { id: "u4", name: "Dario", asked: { name: "Dario Ricci" } },
  { id: "u6", name: "Fabio" }
];
/** The People list's rows, each as its line under the name and the names of its buttons. */
async function peopleRows() {
  Object.assign(read, { answer: Promise.resolve({ person: null }), refusal: null, people: PEOPLE });
  const { html } = await rendered(MercbotAppPeople, { ...PROPS, managesHome: true }, (section) => section.load());
  return [...html.matchAll(/<li class="mb-people__row">([\s\S]*?)<\/li>/gu)].map(([, row]) => ({
    line: textOf(/<span class="mb-people__sub">([\s\S]*?)<\/span>/u.exec(row)?.[1]),
    buttons: [...row.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, words]) => textOf(words))
  }));
}

describe("the People list of a connected account, for an owner or admin", () => {
  it("says how each person is linked to the app's user, or why they aren't", async () => {
    expect((await peopleRows()).map((row) => row.line)).toEqual([
      "Anna Rossi, by email address",
      "Bruno Bianchi, picked and confirmed",
      "Carla Conti by email, but confirmed for someone else",
      "Asks to be Dario Ricci",
      "Not found in Basecamp"
    ]);
  });

  it("offers Confirm and Refuse only on a pick asked for, and Undo only on one picked", async () => {
    expect((await peopleRows()).map((row) => row.buttons)).toEqual([[], ["Undo"], [], ["Confirm", "Refuse"], []]);
  });

  it("counts the people past those listed that the app hasn't checked, one or many", async () => {
    const said = [];
    for (const more of [0, 1, 14]) {
      Object.assign(read, { answer: Promise.resolve({ person: null }), refusal: null, people: PEOPLE, more });
      const { html } = await rendered(MercbotAppPeople, { ...PROPS, managesHome: true }, (section) => section.load());
      said.push(textOf(/<li class="mb-people__line">([\s\S]*?)<\/li>/u.exec(html)?.[1] ?? ""));
    }
    expect(said).toEqual([
      "",
      "1 more person isn't checked yet: each is found by email address when they open this page.",
      "14 more people aren't checked yet: each is found by email address when they open this page."
    ]);
  });
});

/** The section once who the person is reads `me`, `drive` having done what the person would, for an owner or not. */
async function own(me, { managesHome = false, drive = () => {} } = {}) {
  Object.assign(read, { answer: Promise.resolve(me), refusal: null });
  return rendered(MercbotAppPeople, { ...PROPS, managesHome }, async (section) => {
    await section.load();
    await drive(section);
  });
}

describe("the person's own line in a connected account", () => {
  it("says the user they picked waits for an owner or admin, with Cancel", async () => {
    const { text } = await own({ person: null, asked: { name: "Anna Rossi" } });
    expect(text).toBe("Who you are in Basecamp You picked Anna Rossi . An owner or admin of the home confirms it before your bots read Basecamp. Cancel");
  });

  it("says the user with their email address is confirmed for someone else, offering no search", async () => {
    const { html, text } = await own({ person: null, taken: "Anna Rossi" });
    expect(text).toBe("Who you are in Basecamp Basecamp's user with your email address, Anna Rossi, is confirmed for someone else: an owner or admin sorts it out.");
    expect(html).not.toContain("<form");
  });

  it("says the user confirmed for them is gone, with the search to pick themselves again", async () => {
    const { html, text } = await own({ person: null, gone: "Anna Rossi" });
    expect(text).toBe("Who you are in Basecamp The Basecamp user confirmed for you, Anna Rossi, is gone. Pick yourself again. Find");
    expect(html).toContain("<form class=\"mb-people__search\"");
  });

  it("tells a member with no user of their email address that an owner or admin confirms their pick", async () => {
    const { text } = await own({ person: null });
    expect(text).toBe("Who you are in Basecamp No Basecamp user has your email address, so your bots read nothing there. Find yourself and pick; an owner or admin confirms it. Find");
  });

  it("tells an owner or admin with no user of their email address that their pick is confirmed at once", async () => {
    const { text } = await own({ person: null }, { managesHome: true });
    expect(text).toBe("Who you are in Basecamp No Basecamp user has your email address, so your bots read nothing there. Find yourself and pick; as an owner or admin, it's confirmed at once. Find");
  });

  it("searches only for two characters or more, trimmed", async () => {
    await own({ person: null }, {
      drive: async (section) => {
        section.words = " A ";
        await section.search();
        section.words = " An ";
        await section.search();
      }
    });
    expect(read.searches).toEqual([["a1", "An"]]);
  });

  it("says No one found. when the search finds no one", async () => {
    const { text } = await own({ person: null }, {
      drive: async (section) => {
        section.words = "Zed";
        await section.search();
      }
    });
    expect(text).toBe("Who you are in Basecamp No Basecamp user has your email address, so your bots read nothing there. Find yourself and pick; an owner or admin confirms it. Find No one found.");
  });
});
