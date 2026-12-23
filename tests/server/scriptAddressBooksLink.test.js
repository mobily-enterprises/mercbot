import assert from "node:assert/strict";
import test from "node:test";
import { LINKED_BOOKS } from "../../packages/apps/src/server/contactsSync.js";
import { createScriptAddressBooks } from "../../packages/apps/src/server/scriptAddressBooks.js";

// An address book of an account its connector keeps to themselves is linked to an app by them alone, as a calendar is
// (D-321, scriptConnected.js mayChange): anyone else's link is refused before anything is written. The connected
// accounts, the run's record calls and the layers' schedule are stood in for.
test("an address book of an account kept by its connector can't be linked by anyone else, and nothing is written", async () => {
  const refusal = Object.assign(new Error("Only the person who connected this account can change what goes through it."), { code: "integrations_account_connector_only" });
  const asked = [];
  const written = [];
  const books = createScriptAddressBooks({
    connectedApps: {
      forRun: () => async (name, args) => {
        asked.push([name, args]);
        if (name === "mayChange") throw refusal;
        return {};
      }
    },
    schedule: { forHome: () => ({ linked: async () => {}, unlinked: async () => {} }) }
  });
  const call = books.forRun({
    ctx: { options: { context: { workspace: { id: "5" } } } },
    limits: {},
    row: { kind: "action" },
    host: async (...args) => written.push(args),
    personOfRun: async () => ({ id: "8" }),
    together: (work) => work()
  });
  await assert.rejects(call("link", [{ provider: LINKED_BOOKS[0], account: "acct-1", id: "book-1", name: "Family" }]), refusal);
  assert.deepEqual([asked.map(([name]) => name), written], [["mayChange"], []]);
});
