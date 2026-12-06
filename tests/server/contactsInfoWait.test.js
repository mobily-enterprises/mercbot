import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";

// contacts_info (D-249) for the contacts layer: an address book that doesn't answer never holds the reply past a step's
// two minutes (botTools.js inTime), for one book's changes as for the list of books; and the tool says which address
// books it reaches, CardDAV's among them (D-259). The two minutes pass on the test's clock.

const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });

/** The turn's tools with Pat's Google Contacts connected, whose every request the app never answers. */
function silentContacts(context) {
  const original = globalThis.fetch;
  globalThis.fetch = () => new Promise(() => {});
  context.after(() => {
    globalThis.fetch = original;
  });
  const integrations = {
    reachableAccounts: async () => [{ id: "1", pluginId: "google-contacts", name: "", label: "pat@example.com", status: "connected" }],
    connections: { accessToken: async () => accessOf("k") }
  };
  return buildTools(turnDoubles({ approvals: {}, computer: null, integrations, seat: SEAT })).tools;
}

/** Lets every pending callback that isn't a timer run. */
const settle = async () => {
  for (let round = 0; round < 50; round += 1) await new Promise((resolve) => setImmediate(resolve));
};

for (const [action, what] of [["changes", "Reading the address book"], ["books", "Reading the address books"]]) {
  test(`contacts_info's ${action} stops waiting for an address book that doesn't answer after two minutes`, async (context) => {
    context.mock.timers.enable({ apis: ["setTimeout"] });
    const tools = silentContacts(context);
    const answer = tools.contactsInfo.execute({ action, bookId: "contactGroups/myContacts" }).then((value) => ({ value }), (error) => ({ error }));
    await settle();
    context.mock.timers.tick(2 * 60 * 1000);
    await settle();
    const settled = await Promise.race([answer, Promise.resolve({ waiting: true })]);
    // The bot's answer in words, never an error it's handed (connectedAppWords.test.js).
    assert.deepEqual(settled.value, { error: `${what} is still going after two minutes and may yet finish. Look at what it was changing before you try it again.` });
  });
}

test("contacts_info says it reads Google's, Outlook's and CardDAV address books", () => {
  const tools = buildTools(turnDoubles({ approvals: {}, computer: null, seat: SEAT })).tools;
  assert.equal(
    tools.contactsInfo.description,
    "The person's connected address books (Google Contacts, Outlook or a CardDAV address book such as iCloud, Fastmail or Nextcloud): books lists each account's address books; changes reads what changed in one since a position, for an app keeping it in sync."
  );
});

// Outlook's sync and page tokens are Graph's whole addresses, often past 2,000 characters: contacts_info takes what it
// was given back, up to 4,000, as the calendar tools do.
test("contacts_info's changes take a sync or page token of up to 4,000 characters", () => {
  const schema = buildTools(turnDoubles({ approvals: {}, computer: null, seat: SEAT })).tools.contactsInfo.inputSchema;
  const token = `https://graph.microsoft.com/v1.0/me/contactFolders/c/contacts/delta?$deltatoken=${"a".repeat(3950)}`.slice(0, 4000);
  assert.equal(schema.safeParse({ action: "changes", syncToken: token, pageToken: token }).success, true);
  assert.equal(schema.safeParse({ action: "changes", syncToken: `${token}a` }).success, false, "past 4,000: refused");
  assert.equal(schema.safeParse({ action: "changes", pageToken: `${token}a` }).success, false, "past 4,000: refused");
});
