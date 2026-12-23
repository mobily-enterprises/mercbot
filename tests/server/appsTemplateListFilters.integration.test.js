import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { asMember } from "../support/templateTests.mjs";

// What a ready-made app's lists leave out (their `where`, run by the data gate on the test database): Appointments'
// Calendar never shows a cancelled appointment, and Contacts' People finds a person by a piece of their name or by one
// of their tags, and Only mine shows only the people the person using it looks after.

/** `templateKey`'s app afresh (freshTemplateApp), with `shown`: one field of each record `name` lists on `screen`, with the screen's state as `state` says. */
async function installed(context, slug, templateKey) {
  const fresh = await freshTemplateApp(context, templateKey, slug);
  const { runtime, ctx, app } = fresh;
  const shown = async (screen, name, field, state = {}) => (await runtime.query(ctx, { slug: app.slug, screen, query: name, state })).records.map((row) => row[field]);
  return { ...fresh, shown };
}

test("Appointments' Calendar shows every appointment but a cancelled one", async (context) => {
  const { gate, ctx, shown } = await installed(context, "appts-calendar", "appointments");
  const trim = await gate.create(ctx, "services", { name: "Trim", minutes: 30, price: 2500, bookable: true });
  const at = "2030-03-04T10:00:00.000Z";
  await gate.create(ctx, "appointments", { name: "Lena", email: "lena@example.com", service: trim.id, starts: at, status: "Confirmed" });
  await gate.create(ctx, "appointments", { name: "Sam", email: "sam@example.com", service: trim.id, starts: at });
  await gate.create(ctx, "appointments", { name: "Kim", email: "kim@example.com", service: trim.id, starts: at, status: "Cancelled" });
  await gate.create(ctx, "appointments", { name: "Ola", email: "ola@example.com", service: trim.id, starts: at, status: "Done" });
  assert.deepEqual((await shown("calendar", "appointments_shown", "name")).sort(), ["Lena", "Ola", "Sam"]);
});

test("Contacts' People", async (context) => {
  const { cleanup, home, gate, ctx, shown } = await installed(context, "contacts-people-finds", "contacts");
  const bo = await asMember(home, cleanup, "Bo");
  await gate.create(ctx, "contacts", { name: "Ana Ruiz", email: "ana@harbour.example.com", tags: ["supplier"], owner: String(home.userId) });
  await gate.create(ctx, "contacts", { name: "Ben Okafor", email: "ben@school.example.com", tags: ["school"], owner: bo.actor.id });
  await gate.create(ctx, "contacts", { name: "Cy Moss", email: "cy@example.com" });
  const people = (state) => shown("people", "contacts_shown", "name", { search: "", mine: "everyone", ...state });

  await context.test("lists everyone at first", async () => {
    assert.deepEqual(await people({}), ["Ana Ruiz", "Ben Okafor", "Cy Moss"]);
  });
  await context.test("finds a person by a piece of their name, whatever its case", async () => {
    assert.deepEqual(await people({ search: "OKAF" }), ["Ben Okafor"]);
  });
  await context.test("finds a person by one of their tags", async () => {
    assert.deepEqual(await people({ search: "supplier" }), ["Ana Ruiz"]);
  });
  await context.test("Only mine shows only the people the person using it looks after", async () => {
    assert.deepEqual(await people({ mine: "mine" }), ["Ana Ruiz"]);
  });
});
