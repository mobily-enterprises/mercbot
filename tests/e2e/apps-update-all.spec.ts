import { connectTestDb, expect, homeWithBen, test } from "./harness";

// Update all (D-221), as an owner uses it: in a home of the test's own, removed after the test even when it fails or
// times out, its starter apps (Contacts and To-dos, D-130, and the sample Calendar, D-277, made from their templates) are
// set back to an older version of their template, so each has an update. The test target never reads the BotApps
// repository (APP_ENV test), so the versions it shipped with are the ones offered.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/apps-update-all.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

let knex: ReturnType<typeof connectTestDb>;
let home: Awaited<ReturnType<typeof homeWithBen>> | null = null;
test.beforeEach(async () => {
  knex = connectTestDb();
  home = null;
});
// After the test, a timed-out one too: its home goes with everything in it.
test.afterEach(async () => {
  await home?.remove();
  await knex.destroy();
});

test("Update all takes each app's update, says how many, and goes once none is left", async ({ page }) => {
  home = await homeWithBen(page, knex);
  const { homeId, path } = home;
  await page.goto(`${path}/apps`);
  const button = page.getByTestId("apps-update-all");
  await expect(page.getByText("Contacts", { exact: true }).first()).toBeVisible();
  await expect(button).toHaveCount(0);
  const behind = await knex("apps").where({ workspace_id: homeId }).whereNotNull("template_key").update({ template_version: "old" });
  expect(behind).toBe(3);
  await page.reload();
  await expect(button).toHaveText("Update all");
  // The page asks round after round until the server answers that none is left, or refuses (AppsHome.vue updateAll).
  // Each app's update runs its saved tests first (D-175): real work, whose time is the machine's, so what is waited for
  // is that answer itself, within the test's own time, not an assertion's few seconds.
  const lastRound = page.waitForResponse(async (response) => response.request().method() === "POST"
    && new URL(response.url()).pathname === `/api${path}/apps/template-update-all`
    && (!response.ok() || (await response.json()).remaining === 0), { timeout: 0 });
  await button.click();
  await lastRound;
  // The snackbar, a status, whatever it says of the apps: each outcome of Update all names them (AppsHome.vue updateAll).
  await expect(page.getByRole("status").filter({ hasText: /\bapps?\b/u })).toHaveText("3 apps are on their new versions.");
  await expect(button).toHaveCount(0);
  expect(await knex("apps").where({ workspace_id: homeId, template_version: "old" }).count({ n: "*" }).first()).toEqual({ n: "0" });
});
