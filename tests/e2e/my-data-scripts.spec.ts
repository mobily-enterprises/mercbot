import { HOME, cleanupAfterEach, connectTestDb, expect, homeApi, homeOpened, keepShot, test, type Page } from "./harness";

// BotApp Center's Scripts at a phone's and a computer's width (the owner's phone test, 2026-12-07): each app with
// scripts is one closed button, its name and how many scripts it has, in the apps' name order; opened (a click, or
// Enter and Space from the keyboard) it says so (aria-expanded) and lists exactly that app's scripts, in their keys'
// order, with Open <app> above them. An app whose scripts' last runs failed says how many on its button, in the error
// colour. The test target's fixtures give the owner's home Leads, with four scripts (tests/support/fixtures.mjs), and
// its first open the sample Calendar (D-277), with its template's four (packages/apps/templates/calendar.json); each test
// opens the home first, so Calendar is there whichever file opened it before. One test adds a failed run of Promote, as
// a run records it (scripts.js), and takes it away after.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/my-data-scripts.spec.ts
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

/** Leads' scripts, as the fixtures save them, by key: grade, lead_rules, promote, top. */
const LEADS = [
  "Grades a score: A from 80, B from 50, else C",
  "Scores are at most 100, and every lead gets a reference",
  "Marks a lead as won",
  "The three best leads, numbered"
];

/** Each app's button, as a person finds it: its name and how many scripts it has. */
const appButtons = (page: Page) => page.getByRole("button", { name: /^\S.* \d+ scripts?( · \d+ failed)?$/u });
/**
 * The home opened first (homeOpened), and its sample Calendar's scripts in place: the first open adds Calendar, whose
 * scripts come with its install a moment after the read that started it.
 */
async function homeWithCalendar(page: Page) {
  await homeOpened(page, HOME);
  const api = await homeApi(page);
  await expect.poll(async () => (await api.get("/apps-scripts")).scripts.filter((script: { app: { name: string } }) => script.app.name === "Calendar").length,
    { message: "the sample Calendar's scripts" }).toBe(4);
}

/** The opened apps' lists of scripts. */
const scriptLists = (page: Page) => page.getByRole("list", { name: /^Scripts of /u });

for (const width of [390, 1280]) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("each app is a closed button with its name and how many scripts it has, listing no script", async ({ page }, testInfo) => {
      await homeWithCalendar(page);
      await page.goto(`${HOME}/apps?tab=scripts`);
      await expect(appButtons(page)).toHaveText(["Calendar 4 scripts", "Leads 4 scripts"], { useInnerText: true });
      for (const button of await appButtons(page).all()) await expect(button).toHaveAttribute("aria-expanded", "false");
      await expect(scriptLists(page)).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await keepShot(page, testInfo.outputPath(`scripts-closed-${width}.png`), { animations: "disabled" });
    });

    test("an opened app lists exactly its scripts under Open, and closes again from the keyboard", async ({ page }, testInfo) => {
      await homeWithCalendar(page);
      await page.goto(`${HOME}/apps?tab=scripts`);
      const button = page.getByRole("button", { name: "Leads 4 scripts" });
      await button.click();
      await expect(button).toHaveAttribute("aria-expanded", "true");
      const list = page.getByRole("list", { name: "Scripts of Leads" });
      await expect(list.getByRole("listitem")).toHaveCount(LEADS.length);
      await expect(list.getByRole("listitem")).toContainText(LEADS);
      await expect(scriptLists(page)).toHaveCount(1);
      await expect(page.getByRole("button", { name: "Open Leads" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await keepShot(page, testInfo.outputPath(`scripts-open-${width}.png`), { animations: "disabled" });

      await button.focus();
      await page.keyboard.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "false");
      await expect(scriptLists(page)).toHaveCount(0);
      await page.keyboard.press("Space");
      await expect(button).toHaveAttribute("aria-expanded", "true");
    });

    test("an app whose script's last run failed says so on its button, in the error colour", async ({ page }, testInfo) => {
      await homeWithCalendar(page);
      const knex = connectTestDb();
      const home = await knex("workspaces").where({ slug: HOME.slice("/w/".length) }).first("id");
      const leads = await knex("apps").where({ workspace_id: home.id, name: "Leads" }).first("id");
      const promote = await knex("app_scripts").where({ workspace_id: home.id, app_id: leads.id, key: "promote", draft: false }).first("id");
      const [{ id }] = await knex("app_script_runs").insert({ workspace_id: home.id, script_id: promote.id, ok: false, error: "records.update: no such lead", via: {} }).returning("id");
      cleanup.after(async () => {
        await knex("app_script_runs").where({ id }).del();
        await knex.destroy();
      });
      await page.goto(`${HOME}/apps?tab=scripts`);
      await expect(appButtons(page)).toHaveText(["Calendar 4 scripts", "Leads 4 scripts · 1 failed"], { useInnerText: true });
      const button = page.getByRole("button", { name: "Leads 4 scripts · 1 failed" });
      await expect(button).toHaveAttribute("aria-expanded", "false");
      const failed = button.getByText("· 1 failed", { exact: true });
      const [colour, error] = await failed.evaluate((element) => {
        const probe = document.createElement("span");
        probe.style.color = "rgb(var(--v-theme-error))";
        element.appendChild(probe);
        const colours = [getComputedStyle(element).color, getComputedStyle(probe).color];
        probe.remove();
        return colours;
      });
      expect(colour).toBe(error);
      await keepShot(page, testInfo.outputPath(`scripts-failed-${width}.png`), { animations: "disabled" });
    });
  });
}
