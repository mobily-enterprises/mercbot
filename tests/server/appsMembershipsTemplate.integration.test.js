import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Members and renewals, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("membershipsTemplateBefore.json");

test("an app on the old Members and renewals takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "memberships", slug: "memberships-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "members", { name: "Hannah", plan: "Yearly", renews: day(10), status: "Active" });
  await gate.create(ctx, "members", { name: "Diego", plan: "Monthly", renews: day(-90), status: "Lapsed" });
  const before = await records(["members"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["members"]), before, "every record exactly as it was");
  assert.deepEqual(await shown("members", "members_shown", "name"), ["Diego", "Hannah"]);
  assert.deepEqual(await shown("members", "members_shown_2", "name"), ["Hannah"]);
});

// A member number is M- and four to six digits (its pattern): one typed otherwise is refused in words that show the form.
test("a member number not like M-0042 is refused, saying what it looks like", async (context) => {
  const home = await appsHome(context, { slug: "memberships-number" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "memberships");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  await assert.rejects(gate.create(ctx, "members", { name: "Kim Park", member_number: "42" }), { statusCode: 400, code: "apps_value_out_of_range", message: "Member number: should be M- and four to six digits, e.g. M-0042." });
  await gate.create(ctx, "members", { name: "Kim Park", member_number: "M-0042" });
  assert.equal((await gate.read(ctx, "members")).records.length, 1);
});

// Renew is on a member's page only when they're due (its showIf): Lapsed, or Active and renewing soon or with no date.
// An Active member renewing in months, or a Cancelled one, has none: a press of it, as the app's own tests press, is
// refused in these words, and the member renewing soon has it.
test("Renew isn't offered to an Active member renewing in months, nor to a Cancelled one", async (context) => {
  const home = await appsHome(context, { slug: "memberships-renew" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "memberships");
  assert.deepEqual(errors, []);
  const renewing = (name, values) => ({
    name: `Renew ${name}`,
    today: "2026-06-08",
    given: [{ table: "members", values: { name, plan: "Yearly", ...values } }],
    steps: [{ press: "content/1/onOpen", row: { name }, expect: { screen: "member" } }, { press: "Renew", expect: { notify: "Renewed." } }]
  });
  const outcome = await home.apps.appTests.run(ctx, {
    slug: app.slug,
    tests: [
      renewing("Hannah", { renews: "2026-09-08", status: "Active" }),
      renewing("Diego", { renews: "2026-05-01", status: "Cancelled" }),
      renewing("Rosa", { renews: "2026-06-20", status: "Active" })
    ]
  });
  const hidden = "pressing \"Renew\" was refused: \"Renew\" isn't on the screen right now (its showIf hides it), so it can't be pressed.";
  assert.deepEqual(outcome.results.map((result) => [result.name, result.ok ? "passes" : result.why]), [
    ["Renew Hannah", `Test "Renew Hannah", step 2: ${hidden}`],
    ["Renew Diego", `Test "Renew Diego", step 2: ${hidden}`],
    ["Renew Rosa", "passes"]
  ]);
});
