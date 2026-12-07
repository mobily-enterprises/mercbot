import { connectTestDb, expect, homeWithBen, test } from "./harness";

// Update all (D-221), as an owner uses it: in a home of the test's own, removed afterwards even when it fails, its starter
// apps (Contacts and To-dos, D-130, and the sample Calendar, D-277, made from their templates) are set back to an older
// version of their template, so each has an update. The test target never reads the BotApps repository (APP_ENV test), so the versions it shipped
// with are the ones offered.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/apps-update-all.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

test("Update all takes each app's update, says how many, and goes once none is left", async ({ page }) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  try {
    await page.goto(`${home.path}/apps`);
    const button = page.getByTestId("apps-update-all");
    await expect(page.getByText("Contacts", { exact: true }).first()).toBeVisible();
    await expect(button).toHaveCount(0);
    const behind = await knex("apps").where({ workspace_id: home.homeId }).whereNotNull("template_key").update({ template_version: "old" });
    expect(behind).toBe(3);
    await page.reload();
    await expect(button).toHaveText("Update all");
    await button.click();
    // Its answer comes when the server's round ends: each app's update runs its saved tests first (D-175), about 2 s an
    // app on an idle machine, and a round may last UPDATE_ALL_MS (20 s, registerRoutes.js), so the snackbar is waited for
    // that long and a little more, not JSKIT's 10 s.
    await expect(page.locator(".v-snackbar__content")).toHaveText("3 apps are on their new versions.", { timeout: 25_000 });
    await expect(button).toHaveCount(0);
    expect(await knex("apps").where({ workspace_id: home.homeId, template_version: "old" }).count({ n: "*" }).first()).toEqual({ n: "0" });
  } finally {
    await home.remove();
    await knex.destroy();
  }
});
