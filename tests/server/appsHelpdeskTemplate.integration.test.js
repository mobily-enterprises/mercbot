import assert from "node:assert/strict";
import test from "node:test";
import { periodStart } from "../../packages/apps/src/server/periodTotals.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, at, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// The IT helpdesk, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("helpdeskTemplateBefore.json");

test("an app on the old IT helpdesk takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "helpdesk", slug: "helpdesk-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "tickets", { title: "Printer", priority: "Urgent", status: "New", opened: at(-1) });
  await gate.create(ctx, "tickets", { title: "Fixed", status: "Resolved", opened: at(-5) });
  // Reopened through Edit before the rule that clears its day: it isn't resolved, so it isn't counted as resolved.
  await gate.create(ctx, "tickets", { title: "Reopened", status: "In progress", opened: at(-8), resolved_on: day(-6) });
  const before = await records(["tickets"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["tickets"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("tickets", "tickets_shown", "title"), ["Printer", "Reopened"]);
  const weeks = await home.apps.runtime.query(ctx, { slug: app.slug, screen: "summary", query: "byWeek" });
  assert.deepEqual(weeks.totals, [], "Resolved each week: the only resolved ticket has no day");
});

// The review, 2026-12-12. Summary's "Resolved each week" grouped every ticket by the day it was resolved, so the open
// ones, with none, made a point of their own, "(none)", counting every open ticket as resolved. And a resolved ticket
// left Tickets and Mine for no screen at all; it waits under Resolved, the latest resolved first, as Assets' Retired.
test("Resolved each week counts only resolved tickets, and a resolved ticket waits under Resolved", async (context) => {
  holdToday(context);
  const home = await appsHome(cleanupStack(context), { slug: "helpdesk-resolved" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "helpdesk");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  await gate.create(ctx, "tickets", { title: "Printer", status: "New", opened: at(-1) });
  await gate.create(ctx, "tickets", { title: "Laptop", status: "In progress", opened: at(-2) });
  await gate.create(ctx, "tickets", { title: "VPN", status: "Resolved", opened: at(-12), resolved_on: day(-9) });
  await gate.create(ctx, "tickets", { title: "Wi-Fi", status: "Resolved", opened: at(-3), resolved_on: day(-1) });

  const weeks = (await runtime.query(ctx, { slug: app.slug, screen: "summary", query: "byWeek" })).totals;
  assert.deepEqual(weeks.map((week) => [week.key, week.count]), [[periodStart(day(-9), "week"), 1], [periodStart(day(-1), "week"), 1]]);
  const shown = async (name) => (await runtime.query(ctx, { slug: app.slug, screen: "tickets", query: name })).records.map((row) => row.title);
  assert.deepEqual(await shown("tickets_shown"), ["Printer", "Laptop"]);
  assert.deepEqual(await shown("tickets_shown_3"), ["Wi-Fi", "VPN"], "under Resolved");
});

// The review, 2026-12-12: a ticket's resolved day was set only by Mark as resolved, so one resolved through Edit's
// status had none (never counted in Resolved each week) and one reopened through Edit kept its own (counted though it
// left Resolved). The rule resolved_date keeps it true to the status, however the status changes.
test("a ticket resolved through Edit is dated today, and one reopened loses its day, so Resolved each week counts it only while resolved", async (context) => {
  holdToday(context);
  const home = await appsHome(cleanupStack(context), { slug: "helpdesk-reopened" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "helpdesk");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const ticket = await gate.create(ctx, "tickets", { title: "Printer", status: "In progress", opened: at(-3) });
  await gate.create(ctx, "tickets", { title: "VPN", status: "Resolved", opened: at(-12), resolved_on: day(-9) });
  const resolvedOn = async () => (await runtime.query(ctx, { slug: app.slug, screen: "ticket", query: "tickets_record", params: { id: String(ticket.id) } })).record.resolved_on ?? null;
  const weeks = async () => (await runtime.query(ctx, { slug: app.slug, screen: "summary", query: "byWeek" })).totals.map((week) => [week.key, week.count]);

  await gate.update(ctx, "tickets", ticket.id, { status: "Resolved" });
  assert.equal(await resolvedOn(), day(0), "resolved through Edit: dated today");
  assert.deepEqual(await weeks(), [[periodStart(day(-9), "week"), 1], [periodStart(day(0), "week"), 1]]);
  await gate.update(ctx, "tickets", ticket.id, { title: "Printer jams" });
  assert.equal(await resolvedOn(), day(0), "a resolved ticket keeps its day as it's saved again");

  await gate.update(ctx, "tickets", ticket.id, { status: "In progress" });
  assert.equal(await resolvedOn(), null, "reopened: no day");
  assert.deepEqual(await weeks(), [[periodStart(day(-9), "week"), 1]]);
});
