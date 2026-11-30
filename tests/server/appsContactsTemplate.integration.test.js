import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Contacts, reshaped onto the platform's pieces: an app made from the old template (People, Mine, Orgs, a form page for
// each contact and organisation) takes the new version with Has updates, and keeps its people and organisations as they
// were, each showing where it should: the people list, Catch up by when each was last contacted, and their pages.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/contactsTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Contacts takes the new one and keeps its people and organisations, each where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "contacts-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  // Installed while the template was the old one, then published, with an organisation, two people and a to-do on it.
  const index = TEMPLATES.findIndex((template) => template.key === "contacts");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "contacts");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const bakery = await home.apps.gate.create(ctx, "organisations", { name: "Harbour Bakery", kind: "Company", website: "https://harbourbakery.example.com" });
  const ana = await home.apps.gate.create(ctx, "contacts", { name: "Ana Ruiz", organisation: String(bakery.id), role: "Owner", email: "ana@harbourbakery.example.com", birthday: "1988-03-02", last_contacted: day(-45) });
  await home.apps.gate.create(ctx, "contacts", { name: "Ben Okafor", role: "Teacher", last_contacted: day(-3) });
  await home.apps.gate.create(ctx, "todos", { title: "Send Ana the quote", status: "To do", contact: String(ana.id) });
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const query = async (screen, name, params) => await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, ...(params ? { params } : {}) });
  const names = async (screen, name) => (await query(screen, name)).records.map((row) => row.name);
  assert.deepEqual(await names("people", "contacts_shown"), ["Ana Ruiz", "Ben Okafor"], "both people are on the list, by name");
  assert.deepEqual(await names("people", "contacts_shown_2"), ["Ana Ruiz"], "only the one not spoken to for over a month is in Catch up");
  assert.deepEqual(await names("organisations", "organisations_shown"), ["Harbour Bakery"]);
  // Their pages: as they were, with the organisation, its people and the to-do they came with.
  const page = (await query("person", "contacts_record", { id: String(ana.id) })).record;
  assert.deepEqual([page.name, page.role, page.email, page.birthday, page.last_contacted], ["Ana Ruiz", "Owner", "ana@harbourbakery.example.com", "1988-03-02", day(-45)]);
  assert.deepEqual((await query("person", "todos_shown", { id: String(ana.id) })).records.map((row) => row.title), ["Send Ana the quote"]);
  assert.equal((await query("organisation", "organisations_record", { id: String(bakery.id) })).record.name, "Harbour Bakery");
  assert.deepEqual((await query("organisation", "contacts_shown", { id: String(bakery.id) })).records.map((row) => row.name), ["Ana Ruiz"]);
});
