import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Customer feedback, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("feedbackTemplateBefore.json");

test("an app on the old Customer feedback takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "feedback", slug: "feedback-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "feedback", { rating: 2, comments: "Late", wants_reply: true, status: "New", received: day(-1) });
  await gate.create(ctx, "feedback", { rating: 5, comments: "Lovely", status: "Followed up", received: day(-5) });
  const before = await records(["feedback"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["feedback"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("inbox", "feedback_shown", "comments"), ["Late"]);
  assert.deepEqual(await shown("inbox", "feedback_shown_2", "comments"), ["Late"]);
});

// Its form's fixed presets are the app's to write, past the visitor fence (D-66, amended 2026-12-02): an app made before
// listed them in its visitor rules' write, so a visitor's request could set them; its update takes them out.
test("an app on the old Customer feedback takes the update, and its visitors no longer write a status or the day it came in", async (context) => {
  const { home, app, takeUpdate } = await oldTemplateApp(context, { key: "feedback", slug: "feedback-presets", before: BEFORE });
  const written = async () => (await home.apps.apps.get(app.slug, {}, home.options)).definition.public.tables.feedback.write;
  const preset = ["status", "received"];
  assert.deepEqual(preset.filter((name) => BEFORE.definition.public.tables.feedback.write.includes(name)), preset, "the old one listed them");
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  assert.deepEqual((await written()).filter((name) => preset.includes(name)), []);
});

// The review, 2026-12-12: feedback marked followed up left the inbox and Wants a reply for no screen at all; it waits
// under Followed up, the latest received first, as Assets' Retired.
test("Feedback followed up leaves the inbox and waits under Followed up", async (context) => {
  holdToday(context);
  const home = await appsHome(cleanupStack(context), { slug: "feedback-followed" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "feedback");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  await gate.create(ctx, "feedback", { rating: 2, comments: "Late", wants_reply: true, status: "New", received: day(-1) });
  await gate.create(ctx, "feedback", { rating: 4, comments: "Fine", status: "Followed up", received: day(-20) });
  await gate.create(ctx, "feedback", { rating: 1, comments: "Broken", wants_reply: true, status: "Followed up", received: day(-2) });
  const shown = async (name) => (await runtime.query(ctx, { slug: app.slug, screen: "inbox", query: name })).records.map((row) => row.comments);
  assert.deepEqual(await shown("feedback_shown"), ["Late"]);
  assert.deepEqual(await shown("feedback_shown_2"), ["Late"]);
  assert.deepEqual(await shown("feedback_shown_3"), ["Broken", "Fine"], "under Followed up");
});
