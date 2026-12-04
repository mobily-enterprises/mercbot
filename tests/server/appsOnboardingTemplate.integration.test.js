import assert from "node:assert/strict";
import test from "node:test";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// New starter onboarding, remade on the ready-made pieces: an app made from the old template takes the new version
// with Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("onboardingTemplateBefore.json");

test("an app on the old New starter onboarding takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "onboarding", slug: "onboarding-update", before: BEFORE });
  const { gate } = home.apps;
  const priya = await gate.create(ctx, "starters", { name: "Priya", start_date: day(7), status: "Preparing" });
  await gate.create(ctx, "onboarding_steps", { starter: priya.id, step: "Laptop", stage: "Before day one", due: day(2), done: false });
  await gate.create(ctx, "onboarding_steps", { starter: priya.id, step: "Badge", stage: "Day one", due: day(7), done: true });
  const before = await records(["starters", "onboarding_steps"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["starters", "onboarding_steps"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("steps", "onboarding_steps_shown", "step"), ["Laptop"]);
  assert.deepEqual(await shown("starter", "onboarding_steps_shown", "step", { id: String(priya.id) }), ["Laptop", "Badge"]);
});
