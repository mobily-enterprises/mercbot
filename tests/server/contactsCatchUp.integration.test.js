import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { createContactsSync } from "../../packages/apps/src/server/contactsSync.js";
import { layerRecords } from "../../packages/apps/src/server/layerAccess.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";

// An app's addressBooks.catchUp() (contactsSync.js) syncs the linked books whose last sync started longest ago first,
// through the real gate, as calendars.catchUp() does: each sync sets `sync_started` as it starts, so a book whose reads
// never end (its first read still going, or its provider refusing) takes its turn with the rest, and is neither left
// behind the finished ones nor ahead of them for good. The schedule stands in, its lease held, so each sync reads nothing.
test("the catch-up takes the linked books whose last sync started longest ago, finished or not", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "contacts-catch-up" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" })
    .onConflict(["workspace_id", "user_id"]).merge();
  const { registry, gate } = appsParts(home, { context });
  const member = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  await createTableCatalog({ registry, gate }).ensureTable(member, "address_books");
  const rec = layerRecords(gate, { ...member, layer: true }, await registry.loadTables(home.options));
  // A book's last sync started on `started`; one that finished then has `synced` too, one whose reads never end has none.
  const book = (externalId, started, { finished }) => rec("create", "address_books", {
    name: externalId, provider: "Google", account: "pat@example.com", external_id: externalId, sync_started: started, ...(finished ? { synced: started } : {})
  });
  const oldest = await book("a", "2030-02-01T00:00:00.000Z", { finished: true });
  const unfinished = await book("b", "2030-02-02T00:00:00.000Z", { finished: false });
  const refused = await book("c", "2030-02-20T00:00:00.000Z", { finished: false });
  await book("d", "2030-02-21T00:00:00.000Z", { finished: false });
  await book("e", "2030-02-28T00:00:00.000Z", { finished: true });
  const schedule = { lease: async () => null, note: async () => {}, forget: async () => {} };
  const layer = createContactsSync({ rec, ask: async () => ({}), schedule });
  assert.deepEqual(await layer.catchUp({ most: 3 }), { synced: [oldest.id, unfinished.id, refused.id] });
});
