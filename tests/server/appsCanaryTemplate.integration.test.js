import assert from "node:assert/strict";
import test from "node:test";
import { templateFile } from "../support/templateFile.mjs";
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

// The person's answer to the review's question (2026-12-12): Canary reads each Gmail inbox's new mail since a position it
// keeps (mail.arrived, D-256), where a search answered only the newest 10 unread of the last day. An app on the search
// takes the update with every email as it was, and the table its positions are kept in.
test("an app on Canary's search takes the update, keeping every email, with a table for each inbox's position", async (context) => {
  const { home, ctx, app, takeUpdate, records } = await oldTemplateApp(context, { key: "canary", slug: "canary-arrived", before: await templateBefore("canarySearchTemplateBefore.json") });
  const { gate } = home.apps;
  await gate.create(ctx, "emails", { message_id: "m1", subject: "Blocked", verdict: "URGENT: card", received: at(-0.1) });
  await gate.create(ctx, "emails", { message_id: "m2", subject: "Sale", verdict: "Not urgent", received: at(-0.2) });
  const before = await records(["emails"]);

  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  assert.deepEqual(await records(["emails"]), before, "every email exactly as it was");
  assert.deepEqual(await records(["canary_mailboxes"]), { canary_mailboxes: [] });
  const { scripts } = await home.apps.scripts.list(app.slug, { runs: 0 }, home.options);
  // The job is the template's own now, whose tests (appsTemplateScripts.test.js runs them) prove it reads mail.arrived from
  // each inbox's kept position.
  const job = scripts.find((script) => script.key === "check_mail");
  assert.equal(job.code, templateFile("canary").scripts.find((script) => script.key === "check_mail").code);
});
