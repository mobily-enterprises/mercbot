import type { Locator } from "@playwright/test";
import { HOME, connectTestDb, expect, keepShot, test, type Page } from "./harness";

// BotApp Center's Activity at a phone's and a computer's width (the owner's phone test, 2026-12-07): under 600px the
// filters are one Filters button opening a sheet whose fields each show their whole label, applied with Apply and taken
// off with Clear; wider they are a row of fields, each label whole; and a change's description, here 300 characters,
// is shown whole at both widths, its words wrapping inside the page. The test target's owner's home gets published
// versions by its owner, written as Mercbot writes them (apps.js publish) and taken away after: one with a long summary,
// and for the filters one in January and one in March 2026, older than any the fixtures made.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/my-data-activity.spec.ts
test.use({ apiGuard: true });

const PREFIX = "published version 7: ";
const SUMMARY = "Adds a notes field to every contact, so the people in this home can keep what they agreed with each person in their own words, see who wrote each note and when, find a note again from the contact's page, and print a contact with its notes for a meeting, a call or a visit at home";
const DESCRIPTION = `${PREFIX}${SUMMARY}`;

/**
 * The test's changes in the owner's home, by its owner as a page's route names them (registerRoutes.js handle), newest of
 * all (Activity lists by id): published versions, each `[number, summary, at]` (at: when, else now). Each change's
 * whole line is `who` + its description.
 */
async function changes(versions: Array<[number, string, string?]>) {
  const knex = connectTestDb();
  const home = await knex("workspaces").where({ slug: HOME.slice("/w/".length) }).first("id", "owner_user_id");
  const owner = await knex("users").where({ id: home.owner_user_id }).first("id", "display_name");
  const actor = { type: "person", id: String(owner.id), name: String(owner.display_name) };
  const ids: string[] = [];
  for (const [number, summary, at] of versions) {
    const [{ id }] = await knex("audit_events").insert({ workspace_id: home.id, actor, via: {}, action: "app", changes: { publishedVersion: { number, kind: "minor", summary } }, ...(at ? { at } : {}) }).returning("id");
    ids.push(String(id));
  }
  return { who: actor.name, remove: async () => { await knex("audit_events").whereIn("id", ids).del(); await knex.destroy(); } };
}

/** The test's long change (changes). */
const longChange = () => changes([[7, SUMMARY]]);

const LABELS = ["Table", "App", "Who", "From", "To"];
/** Whether each filter's label, as shown in `scope`, fits in its own box: [its words, whether it fits], no label clipped. */
const fitsWhole = async (scope: Locator) => {
  const fits = [];
  for (const label of LABELS) {
    const shown = scope.getByText(label, { exact: true }).filter({ visible: true });
    await expect(shown, `the ${label} filter's label is shown once`).toHaveCount(1);
    fits.push([label, await shown.evaluate((element) => element.scrollWidth <= element.clientWidth)]);
  }
  return fits;
};
/** The computer's row of filters: the group named Filters. */
const filterRow = (page: Page) => page.getByRole("group", { name: "Filters" });
/** Whether the page fits in the window: no sideways page. */
const pageFits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

/** The change shown with its description, checked whole: its exact words, nothing cut in its box, its box in the window. */
async function descriptionShownWhole(page: Page, who: string, width: number) {
  expect(DESCRIPTION, "the description this checks is 300 characters").toHaveLength(300);
  // The change's first line: who and what they did.
  const line = page.getByText(`${who} ${DESCRIPTION}`, { exact: true });
  await expect(line).toBeVisible();
  const box = (await line.boundingBox())!;
  expect([await line.evaluate((element) => element.scrollWidth <= element.clientWidth), box.x >= 0, box.x + box.width <= width]).toEqual([true, true, true]);
}

test.describe("on a phone, 390 px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test("the filters are a Filters button whose sheet shows each field's whole label", async ({ page }, testInfo) => {
    await page.goto(`${HOME}/apps?tab=activity`);
    await expect(page.getByLabel("From", { exact: true })).toBeHidden();
    const button = page.getByRole("button", { name: "Filters", exact: true });
    await button.click();
    const sheet = page.getByRole("dialog", { name: "Filters" });
    await expect(sheet.getByRole("button", { name: "Apply" })).toBeVisible();
    expect(await fitsWhole(sheet)).toEqual([["Table", true], ["App", true], ["Who", true], ["From", true], ["To", true]]);
    expect(await sheet.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await keepShot(page, testInfo.outputPath("activity-filters-sheet-390.png"), { animations: "disabled" });
  });

  test("Apply shows only the changes in the sheet's days and the button counts the filters; Clear shows every change again", async ({ page }) => {
    const made = await changes([[3, "In January", "2026-01-15T12:00:00Z"], [4, "In March", "2026-03-15T12:00:00Z"]]);
    const january = page.getByText(`${made.who} published version 3: In January`, { exact: true });
    const march = page.getByText(`${made.who} published version 4: In March`, { exact: true });
    try {
      await page.goto(`${HOME}/apps?tab=activity`);
      await expect(march).toBeVisible();
      await expect(january).toBeVisible();
      await page.getByRole("button", { name: "Filters", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: "Filters" });
      await sheet.getByLabel("From").fill("2026-01-01");
      await sheet.getByLabel("To").fill("2026-01-31");
      const read = page.waitForRequest((request) => request.url().includes("/app-activity"));
      await sheet.getByRole("button", { name: "Apply" }).click();
      const asked = new URL((await read).url()).searchParams;
      expect([asked.get("from"), asked.get("to")]).toEqual(["2026-01-01", "2026-01-31"]);
      await expect(sheet).toBeHidden();
      await expect(january).toBeVisible();
      await expect(march).toHaveCount(0);
      const counted = page.getByRole("button", { name: "Filters: 2 on" });
      await expect(counted).toHaveText("Filters2");

      await counted.click();
      const cleared = page.waitForRequest((request) => request.url().includes("/app-activity"));
      await sheet.getByRole("button", { name: "Clear" }).click();
      const again = new URL((await cleared).url()).searchParams;
      expect([again.get("from"), again.get("to")]).toEqual([null, null]);
      await expect(page.getByRole("button", { name: "Filters", exact: true })).toHaveText("Filters");
      await expect(march).toBeVisible();
      await expect(january).toBeVisible();
    } finally {
      await made.remove();
    }
  });

  test("a 300-character description is shown whole, and the page never scrolls sideways", async ({ page }, testInfo) => {
    const change = await longChange();
    try {
      await page.goto(`${HOME}/apps?tab=activity`);
      await descriptionShownWhole(page, change.who, 390);
      expect(await pageFits(page)).toBe(true);
      await keepShot(page, testInfo.outputPath("activity-390.png"), { animations: "disabled" });
    } finally {
      await change.remove();
    }
  });
});

test.describe("on a computer, 1280 px", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the filters are a row of fields, each label whole, and no Filters button", async ({ page }) => {
    await page.goto(`${HOME}/apps?tab=activity`);
    await expect(page.getByLabel("From", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeHidden();
    expect(await fitsWhole(filterRow(page))).toEqual([["Table", true], ["App", true], ["Who", true], ["From", true], ["To", true]]);
  });

  test("a 300-character description is shown whole", async ({ page }, testInfo) => {
    const change = await longChange();
    try {
      await page.goto(`${HOME}/apps?tab=activity`);
      await descriptionShownWhole(page, change.who, 1280);
      expect(await pageFits(page)).toBe(true);
      await keepShot(page, testInfo.outputPath("activity-1280.png"), { animations: "disabled" });
    } finally {
      await change.remove();
    }
  });
});
