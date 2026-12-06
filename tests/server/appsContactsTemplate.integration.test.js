import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";
import { testServerEnv } from "../support/testEnv.mjs";

// Contacts, reshaped onto the platform's pieces: an app made from the old template (People, Mine, Orgs, a form page for
// each contact and organisation) takes the new version with Has updates, and keeps its people and organisations as they
// were, each showing where it should: the people list, Catch up by when each was last contacted, and their pages.
const BEFORE = await templateBefore("contactsTemplateBefore.json");

test("an app on the old Contacts takes the new one and keeps its people and organisations, each where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "contacts", slug: "contacts-update", before: BEFORE });
  // Installed while the template was the old one, then published, with an organisation, two people and a to-do on it.
  const bakery = await home.apps.gate.create(ctx, "organisations", { name: "Harbour Bakery", kind: "Company", website: "https://harbourbakery.example.com" });
  const ana = await home.apps.gate.create(ctx, "contacts", { name: "Ana Ruiz", organisation: String(bakery.id), role: "Owner", email: "ana@harbourbakery.example.com", birthday: "1988-03-02", last_contacted: day(-75) });
  await home.apps.gate.create(ctx, "contacts", { name: "Ben Okafor", role: "Teacher", last_contacted: day(-3) });
  await home.apps.gate.create(ctx, "todos", { title: "Send Ana the quote", status: "To do", contact: String(ana.id) });

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const query = async (screen, name, params) => await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, ...(params ? { params } : {}) });
  const names = async (screen, name) => (await query(screen, name)).records.map((row) => row.name);
  assert.deepEqual(await names("people", "contacts_shown"), ["Ana Ruiz", "Ben Okafor"], "both people are on the list, by name");
  assert.deepEqual(await names("people", "contacts_shown_2"), ["Ana Ruiz"], "only the one not spoken to for 60 days or more is in Catch up");
  assert.deepEqual(await names("organisations", "organisations_shown"), ["Harbour Bakery"]);
  // Their pages: as they were, with the organisation, its people and the to-do they came with.
  const page = (await query("person", "contacts_record", { id: String(ana.id) })).record;
  assert.deepEqual([page.name, page.role, page.email, page.birthday, page.last_contacted], ["Ana Ruiz", "Owner", "ana@harbourbakery.example.com", "1988-03-02", day(-75)]);
  assert.deepEqual((await query("person", "todos_shown", { id: String(ana.id) })).records.map((row) => row.title), ["Send Ana the quote"]);
  assert.equal((await query("organisation", "organisations_record", { id: String(bakery.id) })).record.name, "Harbour Bakery");
  assert.deepEqual((await query("organisation", "contacts_shown", { id: String(bakery.id) })).records.map((row) => row.name), ["Ana Ruiz"]);
});

// The quality pass (2026-12-06): a fresh Contacts app's Address books named only Google and Outlook, never CardDAV.
test("a fresh Contacts app's Address books part names every kind of address book it may link, each not allowed yet: Google, Outlook and CardDAV", async (context) => {
  const env = testServerEnv({ APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "contacts part test secret" });
  const home = await appsHome(cleanupStack(context), { slug: "contacts-fresh-part", env });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "contacts");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const owner = home.browser({ member: { userId: home.userId, workspace: home.workspace } });
  const answer = await owner("POST", `/api/w/${home.workspace.slug}/apps/${app.slug}/address-books`, { screen: "books", path: "content/0", op: "available", input: {} });
  const notAllowed = (provider, plugin) => ({ provider, problem: `this app may not use ${plugin}: the home's owners and admins allow connected apps in the app's Logic tab`, notAllowed: true });
  assert.deepEqual([answer.status, answer.body], [200, {
    books: [],
    problems: [notAllowed("Google", "google-contacts"), notAllowed("Outlook", "outlook"), notAllowed("CardDAV", "carddav")]
  }]);
});
