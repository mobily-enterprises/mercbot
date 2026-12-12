import { expect, openShell, shell, test, type Page } from "./harness";
import { KEPT, bar, beside, drag, kept } from "./appBar";

// The bar of open apps from the keyboard, and an app's drag and panel beside the chats ended without a drop (D-202), on
// a computer's window, on the Test Preview target: its fixtures give the owner's home the published apps Contacts,
// Orders and Stays. Each test starts with the apps it names open in the bar, in that order, the chats on show. Delete on
// an app's button closes it and the focus goes to the next app's button, else the one before; Shift+F10 opens the app's
// menu, with the focus in it, and Escape brings the focus back to the button; Escape during a drag of an app's icon
// drops the drag where it started; Back to the bar on the panel beside the chats puts the focus on the app's button.
// The tests change no records.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/app-bar-keyboard.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true, viewport: { width: 1280, height: 800 } });
// Each test opens its apps at once, and their frames are still reading their first screens when its checks are done:
// the page is left, as apps-kept-open.spec.ts does, so the guard doesn't wait on what it leaves behind.
test.afterEach(async ({ page }) => {
  if (page.url() !== "about:blank") await page.goto("about:blank").catch(() => null);
});

const NAMES: Record<string, string> = { contacts: "Contacts", orders: "Orders", stays: "Stays" };
/** The bar's buttons, by their test ids, in the order they show. */
const barButtons = (page: Page) => bar(page).locator('[data-testid^="switcher-"]').evaluateAll((buttons) => buttons.map((button) => button.getAttribute("data-testid")));
/** The bar's menu for the app named `name`, while it's open: a menu named by its app. */
const barMenu = (page: Page, name: string) => page.getByRole("menu", { name, exact: true });

/**
 * The shell with `slugs` open in the bar on this device, in that order, and the chats on show. They're kept before the
 * first page runs, once: a shell already running saves its own open apps over anything written beside it.
 */
async function appsOpen(page: Page, slugs: string[]) {
  const apps = slugs.map((slug, at) => ({ slug, name: NAMES[slug], icon: "", color: "", picture: "", path: `/apps/${slug}`, usedAt: at + 1 }));
  await page.addInitScript(({ key, state }) => {
    if (sessionStorage.getItem(`${key}.seeded`)) return;
    sessionStorage.setItem(`${key}.seeded`, "1");
    localStorage.setItem(key, JSON.stringify(state));
  }, { key: KEPT, state: { apps, active: "", beside: "" } });
  await openShell(page);
  await expect.poll(() => barButtons(page)).toEqual(["switcher-chats", ...slugs.map((slug) => `switcher-${slug}`)]);
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
}

test("Delete on an app's button in the bar closes the app and moves the focus to the next app's button", async ({ page }) => {
  await appsOpen(page, ["contacts", "orders", "stays"]);
  await bar(page).getByTestId("switcher-orders").press("Delete");
  await expect.poll(() => barButtons(page)).toEqual(["switcher-chats", "switcher-contacts", "switcher-stays"]);
  await expect(bar(page).getByTestId("switcher-stays")).toBeFocused();
});

test("Delete on the last app's button in the bar closes the app and moves the focus to the button of the app before it", async ({ page }) => {
  await appsOpen(page, ["contacts", "orders", "stays"]);
  await bar(page).getByTestId("switcher-stays").press("Delete");
  await expect.poll(() => barButtons(page)).toEqual(["switcher-chats", "switcher-contacts", "switcher-orders"]);
  await expect(bar(page).getByTestId("switcher-orders")).toBeFocused();
});

test("Delete on the only app's button closes the app and the bar, and the focus goes to the chat's message box", async ({ page }) => {
  await appsOpen(page, ["contacts"]);
  await bar(page).getByTestId("switcher-contacts").press("Delete");
  await expect(bar(page)).toHaveCount(0);
  await expect(shell.composer(page)).toBeFocused();
});

test("Shift+F10 on an app's button opens its menu with the focus in it, and Escape closes it, the focus back on the button", async ({ page }) => {
  await appsOpen(page, ["contacts", "orders"]);
  const button = bar(page).getByTestId("switcher-orders");
  await expect(button).toHaveAttribute("aria-keyshortcuts", "Delete Shift+F10");
  await button.press("Shift+F10");
  await expect(barMenu(page, "Orders").getByRole("menuitem")).toHaveText(["Keep beside the chats", "Close app"]);
  // The focus is on the menu's popover, which holds the menu and takes the focus as it opens, so the arrows reach its
  // items: the menu named Orders is in what's focused.
  await expect.poll(() => page.evaluate(() => document.activeElement?.querySelector('[role="menu"]')?.getAttribute("aria-label") ?? null)).toBe("Orders");

  await page.keyboard.press("Escape");
  await expect(barMenu(page, "Orders")).toBeHidden();
  await expect(button).toBeFocused();
});

test("Escape during a drag of an app's icon drops the drag: no panel opens beside the chats and the chats stay on show", async ({ page }) => {
  await appsOpen(page, ["contacts"]);
  const icon = await bar(page).getByTestId("switcher-contacts").boundingBox();
  if (!icon) throw new Error("The bar's Contacts button has no box.");
  await drag(page, icon, 1280 - 120, 400);
  await expect(page.getByTestId("beside-drop")).toHaveText("Drop here to keep it beside the chats");

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("beside-drop")).toHaveCount(0);
  // Letting go over where the drop target was neither keeps the app beside the chats nor shows it.
  await page.mouse.up();
  await expect(beside(page)).toHaveCount(0);
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
  await expect(bar(page).getByTestId("switcher-contacts")).not.toHaveAttribute("aria-current", "page");
  expect(await kept(page)).toMatchObject({ active: "", beside: "" });
});

test("Back to the bar on the panel beside the chats closes the panel and puts the focus on the app's button", async ({ page }) => {
  await appsOpen(page, ["contacts"]);
  await bar(page).getByTestId("switcher-contacts").click({ button: "right" });
  await barMenu(page, "Contacts").getByRole("menuitem", { name: "Keep beside the chats" }).click();
  await expect(beside(page)).toBeVisible();

  await page.getByTestId("beside-back").click();
  await expect(beside(page)).toHaveCount(0);
  await expect(bar(page).getByTestId("switcher-contacts")).toBeFocused();
  expect((await kept(page)).beside).toBe("");
});
