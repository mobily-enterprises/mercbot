import { describe, expect, it } from "vitest";
import {
  BADGES, BADGE_WORDS, accountLine, actionLabel, addAccountStep, availability, credentialsSavedWords, keyChoices, parts, removeAppQuestion, rowBadge, sharedWith, signInName, signsIn
} from "../../src/components/mercbot/appsCatalogue.js";

// Connect apps' words for an app people sign in to: through Google, Microsoft or GitHub (`oauth`), or through the
// app's own connection point (`mcp`, the general connector, D-34), which is connected like any other once built.
const info = { availability: "Coming soon" };
const notion = (fields = {}) => ({ id: "notion", mcp: { url: "https://mcp.notion.com/mcp" }, info, accounts: [], installed: false, ...fields });

describe("an app that hosts its own connection point", () => {
  it("is signed in to, as an app signed in to through a provider is; one that's coming isn't", () => {
    expect([signsIn(notion()), signsIn({ oauth: { provider: "google" } }), signsIn({ id: "trello", soon: true })]).toEqual([true, true, false]);
  });

  it("is added with Add", () => {
    expect(actionLabel(notion())).toBe("Add");
  });

  it("says it isn't added yet before it is", () => {
    expect(availability(notion())).toBe("Not added yet");
  });

  it("says it needs a sign-in once added with no account signed in", () => {
    expect(availability(notion({ installed: true, accounts: [{ status: "needs-auth" }] }))).toBe("Added; needs sign-in");
  });

  it("names what an added app's own form still needs", () => {
    const email = { info: {}, credentials: { what: "email address and app password" }, installed: true, accounts: [{ status: "needs-auth" }] };
    expect(availability(email)).toBe("Added; needs your email address and app password");
  });

  it("counts its connected accounts", () => {
    expect(availability(notion({ installed: true, accounts: [{ status: "connected" }, { status: "connected" }] }))).toBe("Connected (2 accounts)");
  });

  it("says an app that's coming is coming soon", () => {
    expect(availability({ id: "trello", soon: true, info, accounts: [] })).toBe("Coming soon");
  });
});

// One account line for every app (D-110, D-111): every line has the bin, the first and the only one too, and says in
// words that everyone in the home and their bots use the account, and who added it; only the person who added it and
// the home's owners and admins (the server's canChange) rename, remove or sign it in again.
describe("an account's line", () => {
  const gmail = { id: "gmail", name: "Gmail", oauth: { provider: "google" } };
  const drive = { id: "google-drive", name: "Google Drive", oauth: { provider: "google" } };
  const sedna = { id: "sedna", name: "Sedna", credentials: { home: true, button: "Enter API credentials" } };
  const where = { homeName: "Rivera" };
  const yours = { addedByYou: true, addedBy: "Kim", canChange: true, status: "connected", label: "kim@rivera.example", name: "" };
  const lees = { addedByYou: false, addedBy: "Lee", canChange: false, status: "needs-auth", label: "bookings@rivera.example", name: "" };

  it("says everyone in the home and their bots can read and send from a mailbox", () => {
    expect(accountLine(yours, gmail, where).who).toBe("Everyone in Rivera, and their bots, can read and send from kim@rivera.example.");
    expect(accountLine(lees, gmail, where).who).toBe("Everyone in Rivera, and their bots, can read and send from bookings@rivera.example.");
  });

  // Not a mailbox: used, not read and sent from.
  it("says everyone in the home and their bots can use an account that isn't a mailbox", () => {
    expect(accountLine(yours, drive, where).who).toBe("Everyone in Rivera, and their bots, can use kim@rivera.example.");
  });

  // Before sign-in there's no address yet.
  it("names the account you connect before it is signed in to", () => {
    expect(accountLine({ ...yours, label: null, status: "needs-auth" }, gmail, where).who)
      .toBe("Everyone in Rivera, and their bots, can read and send from the account you connect.");
  });

  it("says who added it: you, or the person by name", () => {
    expect([accountLine(yours, gmail, where).addedBy, accountLine(lees, gmail, where).addedBy]).toEqual(["you", "Lee"]);
  });

  it("lets the person who added it change and remove it, and says it is connected", () => {
    expect(accountLine(yours, gmail, where)).toMatchObject({ canChange: true, canRemove: true, status: "Connected", signIn: "" });
  });

  it("lets no one else change or remove it", () => {
    expect(accountLine(lees, gmail, where)).toMatchObject({ canChange: false, canRemove: false });
  });

  // The home's owners and admins change any account: the server says so.
  it("lets whoever the server says may change it change and remove it", () => {
    expect(accountLine({ ...lees, canChange: true }, gmail, where)).toMatchObject({ addedBy: "Lee", canChange: true, canRemove: true });
  });

  it("is never a switch", () => {
    expect(accountLine(yours, gmail, where)).not.toHaveProperty("canSwitch");
  });

  it("asks before removing it, saying everyone's bots stop using it", () => {
    expect(accountLine(yours, gmail, where).removeQuestion).toBe("Remove it for everyone in Rivera? Their bots stop using it.");
  });

  it("signs in again to the address it has", () => {
    expect(accountLine({ ...yours, status: "needs-auth" }, gmail, where)).toMatchObject({ status: "Needs sign-in", signIn: "Sign in again" });
    expect(accountLine({ ...yours, status: "needs-auth", label: null }, gmail, where).signIn).toBe("Sign in");
    expect(accountLine({ ...yours, status: "failed" }, gmail, where).signIn).toBe("Try again");
    expect(accountLine({ ...yours, status: "more-access" }, gmail, where)).toMatchObject({ status: "Needs more access", signIn: "Sign in again" });
    const sednas = { addedByYou: true, canChange: true, status: "needs-auth", label: null, name: "" };
    expect(accountLine(sednas, sedna, where)).toMatchObject({ canRemove: true, status: "Not connected", signIn: "Enter API credentials" });
  });
});

// A person's own app (plugin.json personal, D-288): its account acts as the person who added it, so the line says only
// they and their bots use it, and only they enter its key; the home's owners and admins may still remove it.
describe("a person's own account's line", () => {
  const compas = { id: "compas", name: "CompAS", personal: true, credentials: { home: false, button: "Enter your CompAS key" } };
  const where = { homeName: "Rivera" };

  it("says only its person and their bots use it, as them", () => {
    const yours = { addedByYou: true, addedBy: "Kim", canChange: true, status: "connected", label: "kim@rivera.example", name: "" };
    expect(accountLine(yours, compas, where)).toMatchObject({
      who: "Only you, and your bots, use kim@rivera.example: it acts as you.", addedBy: "you", canRemove: true,
      removeQuestion: "Remove it? Your bots stop using it."
    });
    expect(sharedWith(compas, "Rivera")).toBe("Only you, and your bots, will use the account you connect: it acts as you.");
  });

  it("is someone else's to enter a key for, though an owner or admin may remove it", () => {
    const lees = { addedByYou: false, addedBy: "Lee", canChange: true, status: "needs-auth", label: null, name: "" };
    expect(accountLine(lees, compas, where)).toMatchObject({
      who: "Only Lee, and their bots, use it: it acts as them.", addedBy: "Lee", canRemove: true, signIn: "",
      removeQuestion: "Remove Lee's account? Their bots stop using it."
    });
  });
});

// The home's key of an app whose keys follow docs/mcp-keys.md (D-290): one an owner or admin adds, which acts as each
// person by their sign-in address; a person's own key wins over it.
describe("the home's key's line", () => {
  const compas = { id: "compas", name: "CompAS", personal: true, credentials: { home: false, button: "Enter your CompAS key" } };
  const where = { homeName: "Rivera" };
  const homeKey = { addedByYou: false, addedBy: "Lee", canChange: true, status: "connected", label: "compas.example", name: "", keyKind: "home" };

  it("says it acts as each person in the home, unless they add their own, and an owner or admin may change its key", () => {
    expect(accountLine(homeKey, compas, where)).toMatchObject({
      who: "Everyone in Rivera, and their bots, use the home's key: it acts as each person, by their sign-in address, unless they add their own key.",
      addedBy: "Lee", canRemove: true, entersKey: true, signIn: "",
      removeQuestion: "Remove the home's key? The bots of everyone without their own key stop using CompAS."
    });
  });

  it("is no one's to change who may not change it", () => {
    expect(accountLine({ ...homeKey, canChange: false }, compas, where)).toMatchObject({ canRemove: false, entersKey: false });
  });

  it("leaves a person's own key with them alone", () => {
    const lees = { addedByYou: false, addedBy: "Lee", canChange: true, status: "connected", label: "lee@rivera.example", name: "", keyKind: "user" };
    expect(accountLine(lees, compas, where).entersKey).toBe(false);
    expect(accountLine({ ...lees, addedByYou: true }, compas, where).entersKey).toBe(true);
  });
});

describe("whose key a person may add", () => {
  const kinds = [{ value: "user", label: "My own key" }, { value: "home", label: "The home's key", managers: true }];
  const compas = { credentials: { fields: [{ id: "key" }, { id: "keyKind", choices: kinds }] } };

  it("offers the home's key only to the home's owners and admins", () => {
    expect(keyChoices(compas.credentials.fields[1], true)).toEqual(kinds);
    expect(keyChoices(compas.credentials.fields[1], false)).toEqual([kinds[0]]);
  });
});

describe("an added app's row in Your apps", () => {
  const gmail = { id: "gmail", name: "Gmail", description: "Read, search and send email.", oauth: { provider: "google" }, connectors: ["gmail"] };
  it("counts its accounts and skills in words people use, never its connectors", () => {
    expect(parts({ ...gmail, accounts: [{ status: "connected" }, { status: "needs-auth" }], skills: [{ name: "triage" }] })).toBe("2 accounts, 1 skill");
    expect(parts({ ...gmail, accounts: [{ status: "connected" }], skills: [] })).toBe("1 account");
  });

  it("says what the app does when it has no account or skill to count", () => {
    expect(parts({ ...gmail, accounts: [], skills: [] })).toBe("Read, search and send email.");
  });
});

describe("who uses an app's accounts, in words", () => {
  it("names reading and sending for a mailbox of any mail app, using for any other app, with the address or the account you connect", () => {
    for (const id of ["gmail", "outlook", "email"]) {
      expect(sharedWith({ id }, "Rivera", "kim@rivera.example"), id).toBe("Everyone in Rivera, and their bots, can read and send from kim@rivera.example.");
    }
    expect(sharedWith({ id: "outlook" }, "Rivera")).toBe("Everyone in Rivera, and their bots, can read and send from the account you connect.");
    expect(sharedWith({ id: "google-calendar" }, "Rivera", "kim@rivera.example")).toBe("Everyone in Rivera, and their bots, can use kim@rivera.example.");
    expect(sharedWith({ id: "notion" }, "Rivera")).toBe("Everyone in Rivera, and their bots, can use the account you connect.");
  });
});

describe("removing an app from the home", () => {
  it("asks first, saying how many accounts go with it", () => {
    const gmail = (accounts) => ({ name: "Gmail", accounts });
    expect(removeAppQuestion(gmail([]), "Rivera")).toBe("Remove Gmail from Rivera? Everyone's bots stop using it.");
    expect(removeAppQuestion(gmail([{ id: "1" }]), "Rivera")).toBe("Remove Gmail from Rivera, with its account? Everyone's bots stop using it.");
    expect(removeAppQuestion(gmail([{ id: "1" }, { id: "2" }]), "Rivera")).toBe("Remove Gmail from Rivera, with its 2 accounts? Everyone's bots stop using it.");
  });
});

// The Add account step (D-110): a label that may stay empty, that everyone in the home and their bots will use it
// (D-111), and what opens next.
describe("the Add account step", () => {
  it("says a window opens on a computer, that the sign-in takes the tab on a phone, and names whose sign-in it is", () => {
    const gmail = { name: "Gmail", oauth: { provider: "google" } };
    expect(addAccountStep(gmail, false)).toEqual({ note: "A Google window opens so you can pick the account.", submit: "Sign in with Google" });
    expect(addAccountStep(gmail, true)).toEqual({ note: "Google's sign-in opens here, then brings you back.", submit: "Sign in with Google" });
    expect(addAccountStep({ name: "Outlook", oauth: { provider: "microsoft" } }, false).submit).toBe("Sign in with Microsoft");
    expect(signInName({ name: "Notion", mcp: { url: "https://mcp.notion.com/mcp" } })).toBe("Notion");
    expect(addAccountStep({ name: "Sedna", credentials: { home: true } }, false)).toEqual({ note: "You enter Sedna's API credentials next.", submit: "Add" });
    // An app that names what its form asks for says it in its own words (an Email account's address and app password).
    expect(addAccountStep({ name: "Email (any provider)", credentials: { what: "email address and app password" } }, false))
      .toEqual({ note: "You enter your email address and app password next.", submit: "Add" });
  });
});

// Saving an app's API credentials (D-93): who in the home it found by email address, and who it didn't. Sedna looks up
// only the home's first 50 people (`more` counts the rest, sednaCredentials.js), each found by email address when they
// open the app's people page: the words never present the first 50 as the whole home.
describe("saving an app's API credentials", () => {
  const saved = (fields) => ({ app: "Sedna", label: "Acme", matched: [{ id: "1" }, { id: "2" }], unmatched: [], ...fields });
  it("says who it found by email address and who wasn't", () => {
    expect(credentialsSavedWords(saved({ more: 0 }))).toBe("Sedna is connected as Acme. 2 people found by email address.");
    expect(credentialsSavedWords(saved({ unmatched: [{ id: "3" }], more: false })))
      .toBe("Sedna is connected as Acme. 2 people found by email address. 1 not found by email: they pick themselves on this page.");
  });

  it("says how many people past those it looked up weren't checked", () => {
    expect(credentialsSavedWords(saved({ unmatched: [{ id: "3" }], more: 12 })))
      .toBe("Sedna is connected as Acme. 2 people found by email address. 1 not found by email: they pick themselves on this page. 12 more weren't checked yet: each is found by email address when they open this page.");
    expect(credentialsSavedWords(saved({ more: 1 })))
      .toBe("Sedna is connected as Acme. 2 people found by email address. 1 more wasn't checked yet: each is found by email address when they open this page.");
  });
});

// An app's badge (D-33) as everyone reads it: a word on its pill, and what it means on hover and to a screen reader.
describe("an app's badge", () => {
  it("is Beta, Tested or Works well, never the glyph the catalogue keeps", () => {
    expect(BADGE_WORDS).toEqual({ b: "Beta", "✓": "Tested", "★": "Works well" });
    expect(Object.keys(BADGES)).toEqual(Object.keys(BADGE_WORDS));
  });
});

// A catalogue row's words (UX pass): an app that's coming is asked for ("Ask for it", then "Asked for"), never a bare
// "Request"; and a row shows a badge only when it tells apart (Tested, Works well), not the Beta every row has, which
// stays on the app's own page.
describe("a catalogue row", () => {
  it("asks for an app that's coming, and says it was asked for", () => {
    expect([actionLabel({ soon: true }), actionLabel({ soon: true, wanted: true }), actionLabel({}), actionLabel({ installed: true })])
      .toEqual(["Ask for it", "Asked for", "Add", "Added"]);
  });

  it("shows Tested or Works well, and no Beta", () => {
    expect([rowBadge({ badge: "b" }), rowBadge({ badge: "✓" }), rowBadge({ badge: "★" })]).toEqual(["", "Tested", "Works well"]);
  });
});
