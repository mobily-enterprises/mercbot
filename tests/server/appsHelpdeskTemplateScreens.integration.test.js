import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { at, day } from "../support/templateTests.mjs";

// The IT helpdesk's Take it and Assigned to me, as the owner uses them on a fresh install.

test("a ticket taken with Take it is its taker's, in progress, and Assigned to me lists only their open tickets", async (context) => {
  const { gate, ctx, press, query } = await freshTemplateApp(context, "helpdesk", "helpdesk-take-it");
  const printer = await gate.create(ctx, "tickets", { title: "Printer jammed", status: "New", opened: at(-1) });
  await gate.create(ctx, "tickets", { title: "VPN", status: "New", opened: at(-2) });
  await gate.create(ctx, "tickets", { title: "Wi-Fi", status: "Resolved", assignee: ctx.actor.id, opened: at(-5), resolved_on: day(-1) });

  await press("ticket", "content/4/content/0/do", { id: String(printer.id) });
  const { record } = await query("ticket", "tickets_record", { id: String(printer.id) });
  assert.deepEqual([record.status, record.assignee?.id], ["In progress", ctx.actor.id]);
  assert.deepEqual((await query("tickets", "tickets_shown_2")).records.map((row) => row.title), ["Printer jammed"]);
});
