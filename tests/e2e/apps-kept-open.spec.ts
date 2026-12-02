import { connectTestDb, expect, HOME, homeApi, openShell, seedChat, shell, test, type Page } from "./harness";

// Apps kept open (D-185, D-202), and a chat's computer minimised (D-197), on the Test Preview target: its fixtures give the
// owner's home a published Contacts app pinned in the sidebar (Ana Ruiz, Ben Okafor, Carla Mendes; tabs People and
// Stages) and the bots Otto and Vera. An app opens one way, wherever it's opened from: on its own screen above the bar of
// open apps at the foot of the page, which stays over a reload; its close comes back to the chats and keeps it in the
// bar; a place outside it (Ask Builder's chat) opens in the chats. On a computer it can be dragged beside the chats, and
// put back in the bar by its button or by dragging its header down. On a phone the bar is the same, with a long press to
// close. A chat's computer minimised is a small card while the person chats, one at a time. The tests change no records;
// the last makes two chats of its own and deletes them.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/apps-kept-open.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const KEPT = `mercbot.openApps.${HOME.split("/").pop()}`;
const kept = (page: Page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) || "{}"), KEPT);
const bar = (page: Page) => page.getByRole("navigation", { name: "App switcher" });
const onShow = (page: Page) => page.frameLocator('[data-testid="switcher-frame-contacts"]');
const beside = (page: Page) => page.getByRole("complementary", { name: "Contacts, beside the chats" });

/** A fresh start: the shell with no app kept open on this device. */
async function noAppsOpen(page: Page, query = "") {
  await openShell(page, query);
  await page.evaluate((key) => localStorage.removeItem(key), KEPT);
  await page.reload();
  await expect(page.locator(".mb-shell")).toBeVisible();
}

/** Drags with the mouse from the middle of `from` to (x, y), in steps, as a person does. */
async function drag(page: Page, from: { x: number, y: number, width: number, height: number }, x: number, y: number) {
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2 - 20, { steps: 4 });
  await page.mouse.move(x, y, { steps: 10 });
}

test("on a computer, a sidebar app opens on its own screen above the bar, stays over a reload, comes back to the chats and closes with Delete", async ({ page }) => {
  await noAppsOpen(page);
  await shell.appRow(page, "Contacts").click();
  await expect(bar(page).getByTestId("switcher-contacts")).toHaveAttribute("aria-current", "page");
  await expect(onShow(page).getByText("Ben Okafor").first()).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`${HOME}(\\?|$)`, "u"));

  await page.reload();
  await expect(onShow(page).getByText("Ben Okafor").first()).toBeVisible();

  // Its close comes back to the chats and keeps it in the bar.
  await expect(onShow(page).getByTestId("jskit-shell-back")).toHaveAttribute("aria-label", "Back to chats");
  await onShow(page).getByTestId("jskit-shell-back").click();
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
  await expect(shell.chat(page).getByRole("textbox").first()).toBeVisible();

  // Ask Builder: the Builder's chat opens in the chats, and the app stays in the bar.
  await bar(page).getByTestId("switcher-contacts").click();
  await onShow(page).getByRole("button", { name: "Ask Builder" }).click();
  await expect(page).toHaveURL(/[?&]chat=\d+/u);
  await expect(shell.chat(page).getByRole("textbox").first()).toHaveValue(/About the app "Contacts"/u);
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");

  // The focused app closes with Delete (its × is the mouse's).
  await bar(page).getByTestId("switcher-contacts").press("Delete");
  await expect(bar(page)).toHaveCount(0);
  expect(await kept(page)).toEqual({ apps: [], active: "", beside: "" });
});

test("on a computer, App Center's tile opens the app the same way, and it's dragged beside the chats and back", async ({ page }) => {
  await noAppsOpen(page);
  await page.goto(`${HOME}/apps`);
  await page.getByTestId("app-tile-contacts").click();
  await expect(page).toHaveURL(new RegExp(`${HOME}(\\?|$)`, "u"));
  await expect(onShow(page).getByText("Ben Okafor").first()).toBeVisible();
  await bar(page).getByTestId("switcher-chats").click();

  // Dragged towards the right, the drop target shows; dropped there, the app sits beside the chats, the chat still in use.
  const icon = await bar(page).getByTestId("switcher-contacts").boundingBox();
  if (!icon) throw new Error("The bar's Contacts button has no box.");
  const size = page.viewportSize() || { width: 1280, height: 720 };
  await drag(page, icon, size.width - 120, size.height / 2);
  await expect(page.getByTestId("beside-drop")).toContainText("Drop here to keep it beside the chats");
  await page.mouse.up();
  await expect(beside(page)).toBeVisible();
  await expect(page.frameLocator('[data-testid="dock-frame-contacts"]').getByText("Ben Okafor").first()).toBeVisible();
  await expect(shell.chat(page).getByRole("textbox").first()).toBeVisible();
  expect((await kept(page)).beside).toBe("contacts");

  // Back to the bar, by its button.
  await beside(page).getByRole("button", { name: "Back to the bar" }).click();
  await expect(beside(page)).toHaveCount(0);
  await expect(bar(page).getByTestId("switcher-contacts")).toBeVisible();

  // Beside again from its menu, then its header dragged down onto the bar.
  await bar(page).getByTestId("switcher-contacts").click({ button: "right" });
  await page.locator(".v-overlay--active .v-list-item", { hasText: "Keep beside the chats" }).click();
  const head = await page.getByTestId("beside-head").boundingBox();
  if (!head) throw new Error("The panel's header has no box.");
  await drag(page, { ...head, width: 120 }, head.x + 60, size.height - 20);
  await expect(bar(page)).toContainText("Drop here to put it back in the bar");
  await page.mouse.up();
  await expect(beside(page)).toHaveCount(0);
  expect((await kept(page)).beside).toBe("");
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
