import { HOME, connectTestDb, expect, keepShot, test, type Page } from "./harness";

// BotApp Center's Scripts at a phone's and a computer's width (the owner's phone test, 2026-12-07): each app with
// scripts is one closed button, its name and how many scripts it has, in the order and with the counts the scripts
// route gives; opened (a click, or Enter and Space from the keyboard) it says so (aria-expanded) and lists exactly that
// app's scripts, with Open <app> above them. An app whose scripts' last runs failed says how many on its button, in the
// error colour. The test target's fixtures give the owner's home Leads, with four scripts; one test adds a failed run of
// Promote, as a run records it (scripts.js), and takes it away after.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/my-data-scripts.spec.ts
test.use({ apiGuard: true });

type Listed = { id: string; key: string; kind: string; summary: string; app: { slug: string; name: string }; lastRun: { ok: boolean } | null };

/** The home's scripts as the route lists them. */
async function listed(page: Page) {
  const response = await page.request.get(`/api${HOME}/apps-scripts`);
  expect(response.ok()).toBe(true);
  return (await response.json()).scripts as Listed[];
}
/** The home's scripts by app in its order: [name, its scripts' summaries, how many of them failed when they last ran]. */
async function scriptsByApp(page: Page) {
  const groups = new Map<string, [string, string[], number]>();
  for (const script of await listed(page)) {
    if (!groups.has(script.app.slug)) groups.set(script.app.slug, [script.app.name, [], 0]);
    const group = groups.get(script.app.slug)!;
    group[1].push(script.summary);
    if (script.kind !== "function" && script.lastRun && !script.lastRun.ok) group[2] += 1;
  }
  return [...groups.values()];
}
const count = (scripts: string[], failed = 0) => `${scripts.length} ${scripts.length === 1 ? "script" : "scripts"}${failed ? ` · ${failed} failed` : ""}`;
/** Each app's button as shown: [its words, aria-expanded]. */
const appButtons = (page: Page) => page.locator(".apps-scripts__app").evaluateAll((buttons) => buttons.map((button) => [(button as HTMLElement).innerText.replace(/\s+/gu, " ").trim(), button.getAttribute("aria-expanded")]));

for (const width of [390, 1280]) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("each app is a closed button with its name and how many scripts it has, listing no script", async ({ page }, testInfo) => {
      const apps = await scriptsByApp(page);
      expect(apps.find(([name]) => name === "Leads")?.[1]).toHaveLength(4);
      await page.goto(`${HOME}/apps?tab=scripts`);
      await expect(page.locator(".apps-scripts__app")).toHaveCount(apps.length);
      expect(await appButtons(page)).toEqual(apps.map(([name, scripts, failed]) => [`${name} ${count(scripts, failed)}`, "false"]));
      await expect(page.locator(".apps-scripts__row")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await keepShot(page, testInfo.outputPath(`scripts-closed-${width}.png`), { animations: "disabled" });
    });

    test("an opened app lists exactly its scripts under Open, and closes again from the keyboard", async ({ page }, testInfo) => {
      const leads = (await scriptsByApp(page)).find(([name]) => name === "Leads")![1];
      await page.goto(`${HOME}/apps?tab=scripts`);
      const button = page.getByRole("button", { name: "Leads 4 scripts" });
      await button.click();
      await expect(button).toHaveAttribute("aria-expanded", "true");
      const list = page.getByRole("list", { name: "Scripts of Leads" });
      await expect(list.locator(".apps-scripts__summary")).toHaveText(leads);
      await expect(page.locator(".apps-scripts__row")).toHaveCount(4);
      await expect(page.getByRole("button", { name: "Open Leads" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      await keepShot(page, testInfo.outputPath(`scripts-open-${width}.png`), { animations: "disabled" });

      await button.focus();
      await page.keyboard.press("Enter");
      await expect(button).toHaveAttribute("aria-expanded", "false");
      await expect(page.locator(".apps-scripts__row")).toHaveCount(0);
      await page.keyboard.press("Space");
      await expect(button).toHaveAttribute("aria-expanded", "true");
    });

    test("an app whose script's last run failed says so on its button, in the error colour", async ({ page }, testInfo) => {
      const promote = (await listed(page)).find((script) => script.app.slug === "leads" && script.key === "promote")!;
      const knex = connectTestDb();
      const home = await knex("workspaces").where({ slug: HOME.slice("/w/".length) }).first("id");
      const [{ id }] = await knex("app_script_runs").insert({ workspace_id: home.id, script_id: promote.id, ok: false, error: "records.update: no such lead", via: {} }).returning("id");
      try {
        await page.goto(`${HOME}/apps?tab=scripts`);
        const button = page.getByRole("button", { name: "Leads 4 scripts · 1 failed" });
        await expect(button).toHaveAttribute("aria-expanded", "false");
        const failed = button.locator(".apps-scripts__failed");
        await expect(failed).toHaveText("· 1 failed");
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
      } finally {
        await knex("app_script_runs").where({ id }).del();
        await knex.destroy();
      }
    });
  });
}
