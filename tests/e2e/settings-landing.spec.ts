import { HOME, connectTestDb, expect, openShell, test, type Page } from "./harness";

// Where Settings lands and how it closes (the owner's phone testing, 7 Dec): opened without naming a section (the
// account menu's Settings, a bare ?settings) it shows All settings, its list of sections with none chosen, and closes
// from there with Close settings or Escape; a link that names a section (See spending) opens that section. At a phone's
// width and a computer's.
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const WIDTHS = [
  { at: "a phone", phone: true, viewport: { width: 390, height: 844 } },
  { at: "a computer", phone: false, viewport: { width: 1280, height: 800 } }
];

// The account button is named by the person (MercbotAccountMenu.vue): the fixtures' home's owner, by their display name.
let person = "";
test.beforeAll(async () => {
  const knex = connectTestDb();
  try {
    const owner = await knex("workspaces").join("users", "users.id", "workspaces.owner_user_id").where("workspaces.slug", HOME.slice("/w/".length)).first("users.display_name as name");
    person = String(owner.name);
  } finally {
    await knex.destroy();
  }
});

/** The account menu, opened from the sidebar's account button (on a phone, in the drawer "Your chats" opens). */
async function accountMenu(page: Page, phone: boolean) {
  const account = page.getByRole("button", { name: person, exact: true }).filter({ visible: true });
  if (phone && !(await account.isVisible())) await page.getByRole("button", { name: /^Your chats/u }).click();
  await account.click();
}

/** Whether the address names Settings, and the section it names ("" for a bare ?settings). */
const addressed = (page: Page) => {
  const query = new URL(page.url()).searchParams;
  return query.has("settings") ? query.get("settings") : null;
};

for (const { at, phone, viewport } of WIDTHS) {
  test.describe(`on ${at}`, () => {
    test.use({ viewport });

    test("the account menu's Settings opens All settings, which Close settings and Escape close", async ({ page }) => {
      await openShell(page);
      const settings = page.getByRole("dialog", { name: "Settings" });
      const sections = settings.getByRole("navigation", { name: "Settings sections" });

      await accountMenu(page, phone);
      await page.getByText("Settings", { exact: true }).click();
      await expect(settings.getByRole("heading", { name: "All settings", exact: true })).toBeVisible();
      // The home's 13 sections (settingsSections.js): Notifications, the person's own, is on Your account (D-306).
      await expect(sections.getByRole("button")).toHaveCount(13);
      await expect(sections.locator("[aria-current]")).toHaveCount(0);
      await expect(settings.getByRole("heading", { name: "General", exact: true })).toHaveCount(0);
      await expect.poll(() => addressed(page)).toBe("");

      await settings.getByRole("button", { name: "Close settings" }).click();
      await expect(settings).toBeHidden();
      await expect.poll(() => addressed(page)).toBeNull();

      await accountMenu(page, phone);
      await page.getByText("Settings", { exact: true }).click();
      await expect(settings.getByRole("heading", { name: "All settings", exact: true })).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(settings).toBeHidden();
      await expect.poll(() => addressed(page)).toBeNull();
    });

    test("See spending opens Spending, and Escape closes Settings from a section", async ({ page }) => {
      await openShell(page);
      const settings = page.getByRole("dialog", { name: "Settings" });
      await accountMenu(page, phone);
      // See spending is in the Spending row's box: beside the row under the pointer, or in the menu on a phone.
      const row = page.getByText("Spending", { exact: true });
      const see = page.getByText("See spending", { exact: true });
      await row.hover();
      await see.click();
      await expect(settings.getByRole("heading", { name: "Spending", exact: true, level: 2 })).toBeVisible();
      await expect.poll(() => addressed(page)).toBe("usage");
      if (phone) {
        // A phone shows the section alone; All settings goes back to the list, the main screen with its own close.
        await expect(settings.getByRole("navigation", { name: "Settings sections" })).toHaveCount(0);
        await settings.getByRole("button", { name: "All settings" }).click();
        await expect(settings.getByRole("heading", { name: "All settings", exact: true })).toBeVisible();
        await expect.poll(() => addressed(page)).toBe("");
        await settings.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Spending", exact: true }).click();
        await expect(settings.getByRole("heading", { name: "Spending", exact: true, level: 2 })).toBeVisible();
      } else {
        await expect(settings.getByRole("navigation", { name: "Settings sections" }).locator("[aria-current='page']")).toHaveText("Spending");
      }
      await page.keyboard.press("Escape");
      await expect(settings).toBeHidden();
    });
  });
}

// What an address opens is the same at every width (only the menu's and the list's places differ): once, at a
// computer's.
test.describe("on a computer", () => {
  test.use({ viewport: WIDTHS[1].viewport });

  test("an address naming no section opens All settings, and one naming General opens General", async ({ page }) => {
    const settings = page.getByRole("dialog", { name: "Settings" });
    await openShell(page, "?settings");
    await expect(settings.getByRole("heading", { name: "All settings", exact: true })).toBeVisible();
    await openShell(page, "?settings=general");
    await expect(settings.getByRole("heading", { name: "General", exact: true })).toBeVisible();
    await expect.poll(() => addressed(page)).toBe("general");
  });
});
