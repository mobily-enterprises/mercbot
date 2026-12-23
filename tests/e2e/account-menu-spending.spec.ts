import { connectTestDb, expect, homeApi, keepShot, newHome, openShell, removeHome, test, type Page } from "./harness";

// The account menu's Spending (D-16, D-73) on a computer and on a phone, with the same words: the row with this
// month's figure, then the box with the month and its figure, whose spending it is, and See spending, which opens
// Settings → Spending. On a computer the box opens beside the row, under the pointer; on a phone, which has no pointer
// to hover with, it is in the menu under the row, the menu as wide as the phone allows and each item 48px tall.
// Help and support's items, beside their row on a computer, open under it on a phone at a tap or Enter, the menu staying
// open, each a 48px target a tap reaches. The account menu is a menu named by the account button, its rows menu items
// (docs/ui-style.md, "Menus"); on a computer the box and Help and support are menus beside their rows, named by them,
// which the right arrow goes into.
// The home is the file's own, a new home of the copy's one person, whose month holds $1.23 of use, added straight to
// its monthly totals as recording does; it goes when the file's tests end. "This month" is the server's (spending.js
// reads its own clock), which the spec can't move: the use goes into the month the server says it reads, and the next
// one in case the month turns between that read and the page's, and the menu's month is checked against the month that
// read answered.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/account-menu-spending.spec.ts
test.use({ apiGuard: true });

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
// Away from the ids recording gives bots, so no use the home's welcome records shares its total's row.
const USE = { bot_id: 990001, user_id: 0, kind: "economy", calls: 2, cost_nano: 1_230_000_000 };

let ownHomeAddress = "";
let ownHomeId = "";
let personName = "";
/** The month the server read the home's use for, as "2026-12" (its /usage answer). */
let usageMonth = "";

/** The month after `month` ("2026-12" to "2027-01"). */
const nextMonth = (month: string) => {
  const [year, number] = month.split("-").map(Number);
  return number === 12 ? `${year + 1}-01` : `${year}-${String(number + 1).padStart(2, "0")}`;
};

/** The file's own home, with $1.23 of use in the month the server reads as this one (and the next). */
async function ownHome(page: Page) {
  if (ownHomeAddress) return ownHomeAddress;
  ownHomeAddress = (await newHome(page, `Menu spending ${Date.now().toString(36)}`)).path;
  const knex = connectTestDb();
  try {
    const home = await knex("workspaces").where({ slug: ownHomeAddress.slice("/w/".length) }).first("id", "owner_user_id");
    ownHomeId = String(home.id);
    personName = String((await knex("users").where({ id: home.owner_user_id }).first("display_name")).display_name);
    const { month } = await (await homeApi(page, ownHomeAddress)).get("/usage");
    usageMonth = String(month);
    for (const each of [month, nextMonth(month)]) await knex("usage_monthly").insert({ workspace_id: home.id, month: `${each}-01`, bot_name: "Otto", ...USE });
  } finally {
    await knex.destroy();
  }
  return ownHomeAddress;
}

test.afterAll(async () => {
  if (!ownHomeId) return;
  const knex = connectTestDb();
  try {
    await removeHome(knex, ownHomeId);
    ownHomeAddress = "";
    ownHomeId = "";
    usageMonth = "";
  } finally {
    await knex.destroy();
  }
});

/**
 * The file's own home's shell: resolves with the month the server reads the home's use for ("2026-12", its /usage
 * answer), the month the menu names; the use is in that month and the next, so a month that turns meanwhile still
 * finds it.
 */
async function openOwnHome(page: Page) {
  const path = await ownHome(page);
  await openShell(page, "", path);
  return usageMonth;
}

/** A month's name as the menu writes it, in the page's own language ("December"). */
const monthName = (page: Page, month: string) => page.evaluate((shown) => new Date(`${shown}-15T12:00:00Z`).toLocaleDateString(undefined, { month: "long", timeZone: "UTC" }), month);

/** The account button, named by the person's name. */
const accountButton = (page: Page) => page.getByRole("button", { name: personName, exact: true });

/** The menu's row with these words, and their items: a menu item each, found by its whole words. */
const menuRow = (page: Page, words: RegExp) => page.getByRole("menuitem").filter({ hasText: words });

/** The menu's Spending row: its word and this month's figure. */
const spendingRow = (page: Page) => menuRow(page, /^Spending\$/u);

// Help and support's items, Mercbot's own (with the apps tour, D-278); this copy adds none.
const HELP_ITEMS = ["Help centre", "Take the apps tour", "Keyboard shortcuts", "About Mercbot"];

/** Help and support's items, wherever they open. */
const helpItems = (page: Page) => menuRow(page, new RegExp(`^(${HELP_ITEMS.join("|")})$`, "u"));

/** The menu's Spending row shows its word and the month's figure. */
async function expectTheRow(page: Page) {
  const row = spendingRow(page);
  await expect(row.getByText("Spending", { exact: true })).toBeVisible();
  await expect(row.getByText("$1.23", { exact: true })).toBeVisible();
  return row;
}

/**
 * The box's words: the month and its figure, whose it is, and its items. The box is the menu its row opens on a computer,
 * named by the row, and the group named Spending in the menu on a phone.
 */
async function expectTheBox(page: Page, month: string, box: ReturnType<Page["locator"]>) {
  await expect(box).toBeVisible();
  await expect(box.getByText(await monthName(page, month), { exact: true })).toBeVisible();
  await expect(box.getByText("$1.23", { exact: true })).toBeVisible();
  await expect(box.getByText("Everyone in this home", { exact: true })).toBeVisible();
  await expect(box.getByRole("menuitem")).toHaveText(["See spending"]);
  return box;
}

/** See spending, from the box, opens Settings at Spending. */
async function seeSpending(page: Page, box: ReturnType<Page["locator"]>) {
  await box.getByText("See spending", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Spending", exact: true, level: 2 })).toBeVisible();
  await expect(settings.getByTestId("month-spending")).toHaveText("$1.23");
}

/** The menu's Help and support row. */
const helpRow = (page: Page) => menuRow(page, /^Help and support$/u);

/** Each item: its words, its height, whether it is wholly on the screen and whether a tap at its middle lands on it. */
const reached = (items: ReturnType<Page["locator"]>) => items.evaluateAll((all) => all.map((item) => {
  const box = item.getBoundingClientRect();
  const onScreen = box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  return [item.textContent?.trim(), Math.round(box.height), onScreen, item.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))];
}));

/** About Mercbot, chosen from Help and support, opens its dialog. */
async function aboutOpens(page: Page) {
  await expect(page.getByRole("dialog", { name: "About Mercbot" })).toBeVisible();
}

test.describe("at a computer's width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("the account menu shows the Spending row and, beside it, the box, and See spending opens Settings → Spending", async ({ page }, testInfo) => {
    const month = await openOwnHome(page);
    await accountButton(page).click();
    const row = await expectTheRow(page);
    await row.hover();
    const box = await expectTheBox(page, month, page.getByRole("menu", { name: /^Spending\s*\$1\.23$/u }));
    await keepShot(page, testInfo.outputPath("account-menu-spending-1280.png"));
    await seeSpending(page, box);
  });

  test("Help and support's items open beside their row under the pointer, and About Mercbot opens its dialog", async ({ page }) => {
    await openOwnHome(page);
    await accountButton(page).click();
    await helpRow(page).hover();
    const items = helpItems(page);
    await expect(items).toHaveText(HELP_ITEMS);
    await expect.poll(() => reached(items)).toEqual(HELP_ITEMS.map((words) => [words, 32, true, true]));
    await items.filter({ hasText: "About Mercbot" }).click();
    await aboutOpens(page);
  });

  test("from the keyboard, Enter opens the menu on Spending, the down arrow reaches Help and support, the right arrow goes into its menu and Escape comes back", async ({ page }) => {
    await openOwnHome(page);
    await accountButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(spendingRow(page)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(helpRow(page)).toBeFocused();
    await page.keyboard.press("ArrowRight");
    const help = page.getByRole("menu", { name: "Help and support", exact: true });
    await expect(help.getByRole("menuitem")).toHaveText(HELP_ITEMS);
    await expect(help.getByRole("menuitem", { name: "Help centre" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(help.getByRole("menuitem", { name: "About Mercbot" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(help).toBeHidden();
    await expect(helpRow(page)).toBeFocused();
  });
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("the account menu shows the Spending row and the box under it, full width with 48px items, and See spending opens Settings → Spending", async ({ page }, testInfo) => {
    const month = await openOwnHome(page);
    await page.getByRole("button", { name: /^Your chats/u }).first().tap();
    await accountButton(page).tap();
    await expectTheRow(page);
    const box = await expectTheBox(page, month, page.getByRole("group", { name: "Spending", exact: true }));

    // The menu fills the phone's width but for 16px each side, nothing in it wider than it, and every item a 48px target.
    const menu = page.getByRole("menu", { name: personName, exact: true });
    // Measured once the menu has grown to its size (it opens from a little smaller).
    await expect.poll(async () => {
      const edges = await menu.boundingBox();
      return edges && [Math.round(edges.x), Math.round(edges.width)];
    }).toEqual([16, 358]);
    expect(await menu.evaluate((list) => list.scrollWidth <= list.clientWidth)).toBe(true);
    const heights = await menu.getByRole("menuitem").evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().height)));
    expect(heights.filter((height) => height < 48)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await keepShot(page, testInfo.outputPath("account-menu-spending-390.png"));

    await seeSpending(page, box);
  });

  test("Help and support's items open under their row at a tap, the menu staying open, each a 48px target a tap reaches", async ({ page }) => {
    await openOwnHome(page);
    await page.getByRole("button", { name: /^Your chats/u }).first().tap();
    await accountButton(page).tap();
    const row = helpRow(page);
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await row.tap();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    const items = helpItems(page);
    await expect(items).toHaveText(HELP_ITEMS);
    await expect.poll(() => reached(items)).toEqual(HELP_ITEMS.map((words) => [words, 48, true, true]));
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await row.tap();
    await expect(items).toHaveCount(0);
    await row.tap();
    await items.filter({ hasText: "About Mercbot" }).tap();
    await aboutOpens(page);
  });

  // As in any of the app's lists, the arrow keys move from item to item.
  test("Help and support's items open under their row with Enter, the down arrow reaches each in turn and the left arrow closes them", async ({ page }) => {
    await openOwnHome(page);
    await page.getByRole("button", { name: /^Your chats/u }).first().tap();
    await accountButton(page).tap();
    const row = helpRow(page);
    await row.focus();
    await page.keyboard.press("Enter");
    await expect(row).toHaveAttribute("aria-expanded", "true");
    const focused: Array<string | undefined> = [];
    for (let step = 0; step < HELP_ITEMS.length; step += 1) {
      await page.keyboard.press("ArrowDown");
      focused.push(await page.evaluate(() => document.activeElement?.textContent?.trim()));
    }
    expect(focused).toEqual(HELP_ITEMS);
    // The left arrow closes them, back on their row; Enter opens them again, and on About Mercbot opens its dialog.
    await page.keyboard.press("ArrowLeft");
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await expect(row).toBeFocused();
    await page.keyboard.press("Enter");
    await helpItems(page).filter({ hasText: "About Mercbot" }).focus();
    await page.keyboard.press("Enter");
    await aboutOpens(page);
  });
});
