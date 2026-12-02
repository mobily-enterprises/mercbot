import { connectTestDb, expect, HOME, homeApi, openShell, seedChat, shell, test, type Page } from "./harness";

// Apps kept open with the chats, and a chat's computer minimised (D-185, D-197), on the Test Preview target: its fixtures give
// the owner's home a published Contacts app pinned in the sidebar (Ana Ruiz, Ben Okafor, Carla Mendes; tabs People and
// Stages) and the bots Otto and Vera. On a computer the sidebar's app opens in a panel beside the chat and stays open
// over a reload; a place outside it (Ask Builder's chat) opens in the chats with the panel still there; from the app's
// own page it moves into a window of its own at the screen it was on, and the page closes as its X does. On a phone it
// opens over the chats with a bar to switch. A chat's computer minimised is a small card while the person chats, one at
// a time. The tests change no records; the last makes two chats of its own and deletes them.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/apps-kept-open.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const KEPT = `mercbot.openApps.${HOME.split("/").pop()}`;
const position = (page: Page) => page.evaluate(() => Number(window.history.state?.position));
const panel = (page: Page) => page.getByRole("complementary", { name: "Open apps" });
const contacts = (page: Page) => page.frameLocator('[data-testid="dock-frame-contacts"]');

/** A fresh start: the shell with no app kept open on this device. */
async function noAppsOpen(page: Page, query = "") {
  await openShell(page, query);
  await page.evaluate((key) => localStorage.removeItem(key), KEPT);
  await page.reload();
  await expect(page.locator(".mb-shell")).toBeVisible();
}

test("on a computer, a sidebar app opens beside the chats, stays over a reload, sends Ask Builder to the chats and closes from its tab", async ({ page }) => {
  await noAppsOpen(page);
  await shell.appRow(page, "Contacts").click();
  await expect(panel(page)).toBeVisible();
  await expect(page.getByTestId("dock-tab-contacts")).toHaveAttribute("aria-selected", "true");
  await expect(contacts(page).getByText("Ben Okafor").first()).toBeVisible();
  // The app's own close is the panel's: it says Close, not where a page would go back to.
  await expect(contacts(page).getByTestId("jskit-shell-back")).toHaveAttribute("aria-label", "Close");
  // The chat beside it is still there to use.
  await expect(shell.chat(page).getByRole("textbox").first()).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${HOME}(\\?|$)`, "u"));

  await page.reload();
  await expect(contacts(page).getByText("Ben Okafor").first()).toBeVisible();

  // Ask Builder, in the panel's narrow app its ⋮: the Builder's chat opens in the chats, and the app stays open.
  await contacts(page).getByTestId("app-more").click();
  await contacts(page).getByRole("menuitem", { name: "Ask Builder" }).click();
  await expect(page).toHaveURL(/[?&]chat=\d+/u);
  await expect(shell.chat(page).getByRole("textbox").first()).toHaveValue(/About the app "Contacts"/u);
  await expect(page.getByTestId("dock-tab-contacts")).toBeVisible();

  // The focused tab closes with Delete (its × is the mouse's).
  await page.getByTestId("dock-tab-contacts").press("Delete");
  await expect(panel(page)).toHaveCount(0);
  expect(JSON.parse(await page.evaluate((key) => localStorage.getItem(key) || "{}", KEPT))).toEqual({ apps: [], active: "" });
});

test("from an app's own page, Open in new window takes the screen it's on and closes the page as its X does", async ({ page }) => {
  await noAppsOpen(page);
  const chatUrl = page.url();
  const atChat = await position(page);
  // Opened beside the chats, then full screen: the page's close goes back to the chats.
  await shell.appRow(page, "Contacts").click();
  await page.getByRole("button", { name: "More for Contacts" }).click();
  await page.locator(".v-overlay--active .v-list-item", { hasText: "Open full screen" }).click();
  await expect(page).toHaveURL(/\/apps\/contacts$/u);
  await page.getByRole("navigation", { name: "App" }).getByRole("link", { name: "Stages" }).click();
  await expect(page).toHaveURL(/\/apps\/contacts\/stages$/u);
  expect(await position(page)).toBe(atChat + 1);

  const opened = page.context().waitForEvent("page");
  await page.getByTestId("app-open-window").click();
  const popup = await opened;
  await expect(popup).toHaveURL(new RegExp(`${HOME}/apps/contacts/stages\\?in=window$`, "u"));
  expect(await popup.evaluate(() => window.name)).toBe("mercbot-app-contacts");
  await expect(popup.getByTestId("jskit-shell-back")).toHaveAttribute("aria-label", "Close window");

  // The page closed as its X does: back at the chats, in place of the app's entry, and Back never returns to it.
  await expect(page).toHaveURL(chatUrl);
  await expect(page.locator(".mb-shell")).toBeVisible();
  expect(await position(page)).toBe(atChat + 1);
  await page.goBack();
  await expect.poll(() => position(page)).toBe(atChat);
  await expect(page).not.toHaveURL(/\/apps\//u);

  const closed = popup.waitForEvent("close");
  await popup.getByTestId("jskit-shell-back").click();
  await closed;
});

test("on a phone, an app opens over the chats with a bar to switch, comes back to the chats and closes with a long press", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await noAppsOpen(page);
  await page.getByRole("button", { name: "Your chats" }).first().click();
  await shell.appRow(page, "Contacts").click();
  const bar = page.getByRole("navigation", { name: "App switcher" });
  await expect(bar.getByTestId("switcher-contacts")).toHaveAttribute("aria-current", "page");
  const app = page.frameLocator('[data-testid="switcher-frame-contacts"]');
  await expect(app.getByText("Ben Okafor").first()).toBeVisible();
  // The drawer closed for it.
  await expect(shell.sidebar(page)).not.toBeInViewport();

  await expect(app.getByTestId("jskit-shell-back")).toHaveAttribute("aria-label", "Back to chats");
  await app.getByTestId("jskit-shell-back").click();
  await expect(bar.getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("switcher-frame-contacts")).toBeHidden();

  await bar.getByTestId("switcher-contacts").click();
  await expect(app.getByText("Ben Okafor").first()).toBeVisible();

  const button = bar.getByTestId("switcher-contacts");
  const box = await button.boundingBox();
  if (!box) throw new Error("The bar's Contacts button has no box.");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(page.locator(".v-overlay--active .v-list-item", { hasText: "Close app" })).toBeVisible();
  await page.mouse.up();
  // The press and hold opened the menu; it didn't also switch.
  await expect(button).toHaveAttribute("aria-current", "page");
  await page.locator(".v-overlay--active .v-list-item", { hasText: "Close app" }).click();
  await expect(bar).toHaveCount(0);
});

test("a computer minimised is a small card while the person chats, and opening another chat's puts it away", async ({ page }) => {
  const knex = connectTestDb();
  const chatIds: string[] = [];
  try {
    const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
    const homeId = String(home.id);
    const me = String(home.owner_user_id);
    const botId = async (name: string) => String((await knex("bots").where({ workspace_id: homeId, name }).first()).id);
    const stamp = Date.now().toString(36);
    const [errands, garden] = [`Errands ${stamp}`, `Garden ${stamp}`];
    chatIds.push((await seedChat(knex, { homeId, title: errands, people: [me], bots: [await botId("Otto")], madeBy: me })).id);
    chatIds.push((await seedChat(knex, { homeId, title: garden, people: [me], bots: [await botId("Vera")], madeBy: me })).id);
    /** A chat's details at its Computer tab, and Watch there. */
    const watch = async (title: string) => {
      await shell.chat(page).getByRole("button", { name: `${title} details`, exact: true }).click();
      const details = shell.details(page, "Chat details");
      await details.getByRole("tab", { name: "Computer", exact: true }).click();
      await details.getByRole("region", { name: "This chat's computer" }).getByRole("button", { name: "Watch", exact: true }).click();
    };
    const live = () => page.getByRole("dialog", { name: "This chat's computer" });

    await openShell(page, `?chat=${chatIds[0]}`);
    await watch(errands);
    await expect(live().locator(".mb-live__whose")).toHaveText(/^Run by Otto · /u);
    await live().getByRole("button", { name: "Minimise the live view" }).click();
    const card = page.getByRole("region", { name: "This chat's computer" }).filter({ has: page.locator(".mb-live__mini-bar") });
    await expect(card.locator(".mb-live__whose")).toHaveText("Watching");
    await expect(live()).toHaveCount(0);
    // The chats take keys and clicks again, and Escape is theirs.
    const box = shell.chat(page).getByRole("textbox").first();
    await box.click();
    await page.keyboard.type("Still here");
    await expect(box).toHaveValue("Still here");
    await box.fill("");
    await page.keyboard.press("Escape");
    await expect(card).toBeVisible();

    await card.getByRole("button", { name: "Restore the live view" }).click();
    await expect(live()).toBeVisible();
    await live().getByRole("button", { name: "Minimise the live view" }).click();

    // Another chat's computer opens in its place: one at a time.
    await shell.chatRow(page, garden).click();
    await watch(garden);
    await expect(live()).toBeVisible();
    await expect(live().locator(".mb-live__whose")).toHaveText(/^Run by Vera · /u);
    await expect(page.locator(".mb-live")).toHaveCount(1);
    await live().getByRole("button", { name: "Close the live view" }).click();
    await expect(page.locator(".mb-live")).toHaveCount(0);
  } finally {
    if (page.url() !== "about:blank") await page.goto("about:blank");
    // Through the server first, so the computers it woke go to sleep with the chats; the rows go either way.
    for (const chatId of chatIds) {
      await (await homeApi(page)).answer("DELETE", `/chats/${chatId}`).catch(() => null);
      await knex("conversations").where({ id: chatId }).del();
    }
    await knex.destroy();
  }
});
