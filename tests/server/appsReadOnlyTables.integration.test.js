import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { addMember, ownerMember } from "../support/homeMembers.mjs";

// A table the person may only read (D-138): the running app's tables say so (`canChange`), so its screens offer them no
// change (appReadOnly.js). An owner keeps a family's list theirs to change; a child in the home reads it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a running app says which of its tables the person may change", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-read-only" });
  const { apps: capability, options, userId, workspace } = home;
  await ownerMember(home);
  const kid = await addMember(home, cleanup, "Kid");
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const { registry, apps } = capability;
  await registry.createTable(owner, { key: "family", fields: [{ key: "name", type: "text", required: true }] }, options);
  await registry.createTable(owner, { key: "notes", fields: [{ key: "text", type: "text", required: true }] }, options);
  await registry.chooseAccess(owner, "family", { read: "everyone", change: "managers" }, options);
  await apps.createApp(owner, { name: "Family" }, options);
  const definition = {
    home: "people",
    screens: {
      people: {
        content: [
          { type: "records", kind: "list", from: "family", name: "person", title: "=row.name", empty: "Nobody yet." },
          { type: "records", kind: "list", from: "notes", name: "note", title: "=row.text", add: "quick", empty: "No notes." }
        ]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(owner, "family", definition, "v1", options)).errors, []);
  await apps.publish(owner, "family", { canManage: true }, options);

  const canChange = async (browser) => {
    const answer = await browser("GET", `/api/w/${workspace.slug}/apps/family`);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return Object.fromEntries(answer.body.tables.map((table) => [table.key, table.canChange]));
  };
  assert.deepEqual(await canChange(home.browser({ member: { userId: kid, workspace, role: "member", permissions: [] } })), { family: false, notes: true }, "the child reads the family's list, and changes notes");
  assert.deepEqual(await canChange(home.browser({ member: { userId, workspace } })), { family: true, notes: true }, "the owner changes both");
});
