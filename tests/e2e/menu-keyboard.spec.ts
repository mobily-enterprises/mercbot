import { readFile } from "node:fs/promises";
import { HOME, connectTestDb, expect, firstOpenDone, test, type Page } from "./harness";

// A menu from the keyboard alone (docs/ui-style.md, "Menus"; WAI-ARIA's menu button pattern), on the Test Preview target:
// a table of My data's Export, on the fixtures' Contacts table. Enter or Space on Export opens its menu with the focus on
// its first item, Down and Up on its first and last; in it Down and Up move through the items, wrapping, Home and End go
// to the first and last; Escape closes it, the focus back on Export; Tab closes it and moves on, as from Export; Enter
// picks the item the focus is on. Every menu of Mercbot's is the same MercbotMenu, so this one stands for them all. The
// tests change no records: the pick downloads the table.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/menu-keyboard.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true, viewport: { width: 1280, height: 800 } });

const exportButton = (page: Page) => page.getByRole("button", { name: "Export" });
const exportMenu = (page: Page) => page.getByRole("menu", { name: "Export" });
const item = (page: Page, name: string) => exportMenu(page).getByRole("menuitem", { name });

/**
 * The Contacts table, read once the home's first open has added its starter apps' fields (To-dos links Contacts, so
 * the shared table's come too; firstOpenDone), with the focus on Export.
 */
async function onExport(page: Page) {
  const knex = connectTestDb();
  try {
    await firstOpenDone(page, knex, HOME.slice("/w/".length));
  } finally {
    await knex.destroy();
  }
  await page.goto(`${HOME}/apps/data/contacts`);
  await expect(page.getByRole("row", { name: /Ana Ruiz/u })).toBeVisible();
  await exportButton(page).focus();
  await expect(exportButton(page)).toHaveAttribute("aria-haspopup", "menu");
  await expect(exportButton(page)).toHaveAttribute("aria-expanded", "false");
}

test("Enter opens Export's menu on its first item; the arrows move, wrapping, Home and End jump; Escape closes it back on Export", async ({ page }) => {
  await onExport(page);
  await page.keyboard.press("Enter");
  await expect(exportButton(page)).toHaveAttribute("aria-expanded", "true");
  await expect(exportMenu(page).getByRole("menuitem")).toHaveText(["CSV (.csv)", "Excel (.xlsx)"]);
  await expect(item(page, "CSV (.csv)")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "Excel (.xlsx)")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "CSV (.csv)")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item(page, "Excel (.xlsx)")).toBeFocused();
  await page.keyboard.press("Home");
  await expect(item(page, "CSV (.csv)")).toBeFocused();
  await page.keyboard.press("End");
  await expect(item(page, "Excel (.xlsx)")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(exportMenu(page)).toBeHidden();
  await expect(exportButton(page)).toBeFocused();
  await expect(exportButton(page)).toHaveAttribute("aria-expanded", "false");
});

test("Space opens Export's menu on its first item, and Tab closes it, moving on as from Export", async ({ page }) => {
  await onExport(page);
  await page.keyboard.press(" ");
  await expect(item(page, "CSV (.csv)")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(exportMenu(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "New record" })).toBeFocused();
});

test("Enter on an item picks it: the menu closes back on Export and the table downloads in that format", async ({ page }) => {
  await onExport(page);
  await page.keyboard.press("Enter");
  await expect(item(page, "CSV (.csv)")).toBeFocused();
  const [download] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("Enter")]);
  expect(download.suggestedFilename()).toBe("contacts.csv");
  expect((await readFile(await download.path(), "utf8")).replace(/^\uFEFF/u, "").split(/\r?\n/u)[0]).toBe("Name,Email,Stage,Notes,Visits,Spent,First name,Last name,Photo,Organisation,Role,Phone,Mobile,Address,Website,Birthday,Tags,Owner,Last contacted,Comes from");
  await expect(exportMenu(page)).toBeHidden();
  await expect(exportButton(page)).toBeFocused();
});

test("Down on Export opens its menu on the first item, and Up on the last", async ({ page }) => {
  await onExport(page);
  await page.keyboard.press("ArrowDown");
  await expect(item(page, "CSV (.csv)")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(exportButton(page)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(item(page, "Excel (.xlsx)")).toBeFocused();
});
