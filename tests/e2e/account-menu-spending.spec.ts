import { connectTestDb, expect, keepShot, newHome, openShell, test, type Page } from "./harness";

// The account menu's Spending (D-16, D-73) on a computer and on a phone, with the same words: the row with this
// month's figure, then the box with the month and its figure, whose spending it is, and See spending, which opens
// Settings → Spending. On a computer the box opens beside the row, under the pointer; on a phone, which has no pointer
// to hover with, it is in the menu under the row, the menu as wide as the phone allows and each item 48px tall.
// Help and support's items, beside their row on a computer, open under it on a phone at a tap or Enter, the menu staying
// open, each a 48px target a tap reaches.
// The home is the file's own, a new home of the copy's one person, whose month holds $1.23 of use, added straight to
// its monthly totals as recording does; it goes when the file's tests end.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/account-menu-spending.spec.ts
test.use({ apiGuard: true });

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
// Away from the ids recording gives bots, so no use the home's welcome records shares its total's row.
const USE = { bot_id: 990001, user_id: 0, kind: "economy", calls: 2, cost_nano: 1_230_000_000 };

let ownHomeAddress = "";

/** The file's own home, with this month's $1.23 of use. */
async function ownHome(page: Page) {
  if (ownHomeAddress) return ownHomeAddress;
  ownHomeAddress = (await newHome(page, `Menu spending ${Date.now().toString(36)}`)).path;
  const knex = connectTestDb();
  try {
    const home = await knex("workspaces").where({ slug: ownHomeAddress.slice("/w/".length) }).first("id");
    const month = `${new Date().toISOString().slice(0, 7)}-01`;
    await knex("usage_monthly").insert({ workspace_id: home.id, month, bot_name: "Otto", ...USE });
  } finally {
    await knex.destroy();
  }
  return ownHomeAddress;
}

test.afterAll(async () => {
  if (!ownHomeAddress) return;
  const knex = connectTestDb();
  try {
    const home = await knex("workspaces").where({ slug: ownHomeAddress.slice("/w/".length) }).first("id");
    if (!home) return;
    await knex("conversations").where({ workspace_id: home.id }).del();
    await knex("bots").where({ workspace_id: home.id }).del();
    for (const table of ["usage_events", "usage_daily", "usage_monthly", "workspace_settings", "workspace_memberships"]) {
      await knex(table).where({ workspace_id: home.id }).del();
    }
    await knex("workspaces").where({ id: home.id }).del();
    ownHomeAddress = "";
  } finally {
    await knex.destroy();
  }
});

/** This month's name as the menu writes it, in the page's own language ("December"). */
const thisMonth = (page: Page) => page.evaluate(() => new Date().toLocaleDateString(undefined, { month: "long", timeZone: "UTC" }));

/** The menu's Spending row. */
const spendingRow = (page: Page) => page.locator(".mb-account-menu .v-list-item", { has: page.getByText("Spending", { exact: true }) });

/** The box's words: the month and its figure, whose it is, and its items. */
async function expectTheBox(page: Page) {
  const box = page.locator(".mb-spending");
  await expect(box).toBeVisible();
  await expect(box.locator(".mb-spending__name")).toHaveText(await thisMonth(page));
  await expect(box.locator(".mb-spending__figure")).toHaveText("$1.23");
  await expect(box.locator(".mb-spending__note")).toHaveText("Everyone in this home");
  await expect(box.locator(".v-list-item")).toHaveText(["See spending"]);
  return box;
}

/** See spending, from the box, opens Settings at Spending. */
async function seeSpending(page: Page, box: ReturnType<Page["locator"]>) {
  await box.getByText("See spending", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Spending", exact: true })).toBeVisible();
  await expect(settings.getByTestId("month-spending")).toHaveText("$1.23");
}

// Help and support's items, Mercbot's own (with the apps tour, D-278); this copy adds none.
const HELP_ITEMS = ["Help centre", "Take the apps tour", "Keyboard shortcuts", "About Mercbot"];

/** The menu's Help and support row. */
const helpRow = (page: Page) => page.locator(".mb-account-menu .v-list-item", { has: page.getByText("Help and support", { exact: true }) });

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
    await openShell(page, "", await ownHome(page));
    await page.locator(".mb-account").click();
    const row = spendingRow(page);
    await expect(row.locator(".mb-account-menu__text")).toHaveText("Spending");
    await expect(row.locator(".mb-account-menu__note")).toHaveText("$1.23");
    await row.hover();
    const box = await expectTheBox(page);
    await keepShot(page, testInfo.outputPath("account-menu-spending-1280.png"));
    await seeSpending(page, box);
  });

  test("Help and support's items open beside their row under the pointer, and About Mercbot opens its dialog", async ({ page }) => {
    await openShell(page, "", await ownHome(page));
    await page.locator(".mb-account").click();
    await helpRow(page).hover();
    const items = page.locator(".v-overlay--active .mb-account-menu").filter({ hasText: "Help centre" }).locator(".v-list-item");
    await expect(items).toHaveText(HELP_ITEMS);
    await expect.poll(() => reached(items)).toEqual(HELP_ITEMS.map((words) => [words, 32, true, true]));
    await items.filter({ hasText: "About Mercbot" }).click();
    await aboutOpens(page);
  });
});

test.describe("on a phone", () => {
  test.use(PHONE);

  test("the account menu shows the Spending row and the box under it, full width with 48px items, and See spending opens Settings → Spending", async ({ page }, testInfo) => {
    await openShell(page, "", await ownHome(page));
    await page.getByRole("button", { name: /^Your chats/u }).first().tap();
    await page.locator(".mb-account").tap();
    const row = spendingRow(page);
    await expect(row.locator(".mb-account-menu__text")).toHaveText("Spending");
    await expect(row.locator(".mb-account-menu__note")).toHaveText("$1.23");
    const box = await expectTheBox(page);

    // The menu fills the phone's width but for 16px each side, nothing in it wider than it, and every item a 48px target.
    const menu = page.locator(".mb-account-menu").first();
    // Measured once the menu has grown to its size (it opens from a little smaller).
    await expect.poll(async () => {
      const edges = await menu.boundingBox();
      return edges && [Math.round(edges.x), Math.round(edges.width)];
    }).toEqual([16, 358]);
    expect(await menu.evaluate((list) => list.scrollWidth <= list.clientWidth)).toBe(true);
    const heights = await menu.locator(".v-list-item").evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().height)));
    expect(heights.filter((height) => height < 48)).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1)).toBe(true);
    await keepShot(page, testInfo.outputPath("account-menu-spending-390.png"));

    await seeSpending(page, box);
  });

  test("Help and support's items open under their row at a tap, the menu staying open, each a 48px target a tap reaches", async ({ page }) => {
    await openShell(page, "", await ownHome(page));
    await page.getByRole("button", { name: /^Your chats/u }).first().tap();
    await page.locator(".mb-account").tap();
    const row = helpRow(page);
    await expect(row).toHaveAttribute("aria-expanded", "false");
    await row.tap();
    await expect(row).toHaveAttribute("aria-expanded", "true");
    const items = page.locator(".mb-inline-submenu .v-list-item");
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
    await openShell(page, "", await ownHome(page));
    await page.getByRole("button", { name: /^Your chats/u }).first().tap();
    await page.locator(".mb-account").tap();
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
    await page.locator(".mb-inline-submenu .v-list-item").filter({ hasText: "About Mercbot" }).focus();
    await page.keyboard.press("Enter");
    await aboutOpens(page);
  });
});
