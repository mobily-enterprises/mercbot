import assert from "node:assert/strict";
import test from "node:test";
import { at, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Canary, remade on the ready-made pieces: an app made from the old template takes the new version with Has updates
// and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("canaryTemplateBefore.json");

test("an app on the old Canary takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "canary", slug: "canary-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "emails", { message_id: "m1", subject: "Blocked", verdict: "URGENT: card", received: at(-0.1) });
  await gate.create(ctx, "emails", { message_id: "m2", subject: "Sale", verdict: "Not urgent", received: at(-0.2) });
  const before = await records(["emails"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["emails"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("urgent", "emails_shown", "subject"), ["Blocked"]);
  assert.deepEqual(await shown("urgent", "emails_shown_2", "subject"), ["Blocked", "Sale"]);
});
