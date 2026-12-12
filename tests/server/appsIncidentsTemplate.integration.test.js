import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner, at, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Health and safety incidents, remade on the ready-made pieces: an app made from the old template takes the new
// version with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("incidentsTemplateBefore.json");

test("an app on the old Health and safety incidents takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "incidents", slug: "incidents-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "incidents", { title: "Slip", happened: at(-1), description: "Wet floor", status: "Reported" });
  await gate.create(ctx, "incidents", { title: "Old", happened: at(-40), description: "Done", status: "Closed" });
  const before = await records(["incidents"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["incidents"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("incidents", "incidents_shown", "title"), ["Slip"]);
  assert.deepEqual(await shown("incidents", "incidents_shown_2", "title"), ["Old"]);
});

/** A new home whose person (a member, as a home's owner always is) installed Health and safety incidents and published it. */
async function incidentsApp(context, slug) {
  const home = await appsHome(context, { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "incidents");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  return { home, ctx, app };
}

// A new incident's preset: it starts as Reported, by the person who reports it, never with no status or no reporter.
test("an incident added on Incidents is reported by the person who added it", async (context) => {
  const { home, ctx, app } = await incidentsApp(context, "incidents-add");
  const { runtime } = home.apps;
  const values = { title: "Loose cable", happened: "2026-06-08T09:00:00.000Z", description: "Across the corridor." };
  await runtime.action(ctx, { slug: app.slug, version: "live", screen: "incidents", path: "content/4/content/0/buttons/0/do", values });
  const shown = (await runtime.query(ctx, { slug: app.slug, screen: "incidents", query: "incidents_shown" })).records;
  assert.deepEqual(shown.map((row) => [row.title, row.status, row.reported_by?.id]), [["Loose cable", "Reported", String(home.userId)]], JSON.stringify(shown));
});

test("Summary counts the incidents by kind and by status", async (context) => {
  const { home, ctx, app } = await incidentsApp(context, "incidents-summary");
  const { gate, runtime } = home.apps;
  const incident = (title, kind, status) => gate.create(ctx, "incidents", { title, happened: "2026-06-01T10:00:00.000Z", description: "Seen.", kind, status });
  await incident("Cut finger", "Injury", "Closed");
  await incident("Burnt hand", "Injury", "Reported");
  await incident("Wet floor", "Near miss", "Investigating");
  const groups = async (name) => (await runtime.query(ctx, { slug: app.slug, screen: "summary", query: name })).totals
    .map((group) => [group.key, group.count])
    .sort(([a], [b]) => String(a).localeCompare(String(b)));
  assert.deepEqual(await groups("byKind"), [["Injury", 2], ["Near miss", 1]]);
  assert.deepEqual(await groups("byStatus"), [["Closed", 1], ["Investigating", 1], ["Reported", 1]]);
});
