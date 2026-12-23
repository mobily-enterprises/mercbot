import { cleanupAfterEach, connectTestDb, expect, expectRefusal, HOME, homeApi, openShell, seedChat, seedMessage, shell, test, type Page } from "./harness";
import { KEPT, bar, beside, drag, kept } from "./appBar";

// Apps kept open (D-185, D-202), and a chat's computer minimised (D-197), on the Test Preview target: its fixtures give the
// owner's home a published Contacts app pinned in the sidebar (Ana Ruiz, Ben Okafor, Carla Mendes; tabs People and
// Stages) and the bots Otto and Vera. An app opens one way, wherever it's opened from: on its own screen above the bar of
// open apps at the foot of the page, which stays over a reload; its close comes back to the chats and keeps it in the
// bar; a place outside it (Ask the Builder's chat) opens in the chats. On a computer it can be dragged beside the chats, and
// put back in the bar by its button or by dragging its header down. On a phone the bar is the same, with a long press to
// close. A chat's computer minimised is a small card while the person chats, one at a time. In BotApp Center a tile's menu
// doesn't open its app and a Ctrl+click opens the app's address in a new tab; an app removed there leaves the bar (its
// Scripts tab when its list doesn't load: appsScriptsLoads.vitest.js). The sidebar's Apps rows are each app's name alone,
// never its chat's last words. The tests change no records, but these: Ask the Builder's test makes the Contacts app's
// chat when the home has none, and deletes it; the computer's makes two chats of its own and deletes them; the removal
// removes the fixtures' Second report app and brings it back; the sidebar's make the person's chat with the Orders app's
// bot, as its chat button does, when they have none, with a message of theirs, and delete what they made.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/apps-kept-open.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

const onShow = (page: Page) => page.frameLocator('[data-testid="switcher-frame-contacts"]');

/**
 * A fresh start: no app kept open on this device, cleared before this tab's first page of the home runs (a page already
 * running would save its own open apps over it), then the shell, or BotApp Center with `apps`. One load.
 */
async function noAppsOpen(page: Page, { apps = false } = {}) {
  await page.addInitScript((key) => {
    if (sessionStorage.getItem(`${key}.cleared`)) return;
    sessionStorage.setItem(`${key}.cleared`, "1");
    localStorage.removeItem(key);
  }, KEPT);
  if (!apps) return openShell(page);
  await page.goto(`${HOME}/apps`);
  await expect(page.getByRole("tab", { name: "My BotApps", selected: true })).toBeVisible();
}

/** A fresh start (noAppsOpen), then Contacts opened from the sidebar, on its own screen above the bar. */
async function contactsOpen(page: Page) {
  await noAppsOpen(page);
  await shell.appRow(page, "Contacts").click();
  await expect(bar(page).getByTestId("switcher-contacts")).toHaveAttribute("aria-current", "page");
  await expect(onShow(page).getByText("Ben Okafor").first()).toBeVisible();
}

/** An open menu, by its name. */
const menu = (page: Page, name: string) => page.getByRole("menu", { name, exact: true });

/** What the page's snackbar says, found by its words' start (`starts`), checked whole. */
const said = (page: Page, starts: string) => page.getByRole("status").filter({ hasText: starts });

test("on a computer, a sidebar app opens on its own screen above the bar and stays over a reload", async ({ page }) => {
  await contactsOpen(page);
  await expect(page).toHaveURL(new RegExp(`${HOME}(\\?|$)`, "u"));

  await page.reload();
  await expect(onShow(page).getByText("Ben Okafor").first()).toBeVisible();
  await expect(bar(page).getByTestId("switcher-contacts")).toHaveAttribute("aria-current", "page");
});

test("on a computer, an open app's close comes back to the chats and keeps it in the bar", async ({ page }) => {
  await contactsOpen(page);
  await expect(onShow(page).getByTestId("jskit-shell-back")).toHaveAttribute("aria-label", "Back to chats");
  await onShow(page).getByTestId("jskit-shell-back").click();
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
  await expect(bar(page).getByTestId("switcher-contacts")).toBeVisible();
  await expect(shell.chat(page).getByRole("textbox").first()).toBeVisible();
});

test("on a computer, the bar's focused app closes with Delete", async ({ page }) => {
  await contactsOpen(page);
  await bar(page).getByTestId("switcher-chats").click();
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
  // The focused app closes with Delete (its × is the mouse's).
  await bar(page).getByTestId("switcher-contacts").press("Delete");
  await expect(bar(page)).toHaveCount(0);
  expect(await kept(page)).toEqual({ apps: [], active: "", beside: "" });
});

test("on a computer, an open app's Ask the Builder opens the Builder's chat in the chats, and the app stays in the bar", async ({ page }) => {
  // The app's chat it makes goes when the test ends, so the next spec asking the Builder about Contacts (apps.spec.ts)
  // makes its own.
  const knex = connectTestDb();
  const appChats = () => knex("conversations").whereIn("app_id", knex("apps").select("id").where({ slug: "contacts" })).pluck("id");
  const had = (await appChats()).map(String);
  cleanup.after(async () => {
    const made = (await appChats()).map(String).filter((id) => !had.includes(id));
    if (made.length) {
      // Away from the chat first, so the page reads nothing of it while it goes.
      await page.goto("about:blank");
      await knex("conversations").whereIn("id", made).del();
    }
    await knex.destroy();
  });
  await contactsOpen(page);
  await onShow(page).getByRole("button", { name: "Ask the Builder" }).click();
  await expect(page).toHaveURL(/[?&]chat=\d+/u);
  // Asked from its list, whose navigation label is People (tests/support/fixtures.mjs).
  await expect(shell.composer(page)).toHaveValue('About the app "Contacts", its People screen: ');
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
  await expect(bar(page).getByTestId("switcher-contacts")).toBeVisible();
});

test("on a computer, BotApp Center's tile opens the app the same way, and it's dragged beside the chats and back", async ({ page }) => {
  await noAppsOpen(page, { apps: true });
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
  await menu(page, "Contacts").getByRole("menuitem", { name: "Keep beside the chats" }).click();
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
  await expect(bar(page).getByTestId("switcher-contacts")).toHaveAttribute("aria-current", "page");
  const app = page.frameLocator('[data-testid="switcher-frame-contacts"]');
  await expect(app.getByText("Ben Okafor").first()).toBeVisible();
  // The drawer closed for it.
  await expect(shell.sidebar(page)).not.toBeInViewport();

  await expect(app.getByTestId("jskit-shell-back")).toHaveAttribute("aria-label", "Back to chats");
  await app.getByTestId("jskit-shell-back").click();
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("switcher-frame-contacts")).toBeHidden();

  await bar(page).getByTestId("switcher-contacts").click();
  await expect(app.getByText("Ben Okafor").first()).toBeVisible();

  const button = bar(page).getByTestId("switcher-contacts");
  const box = await button.boundingBox();
  if (!box) throw new Error("The bar's Contacts button has no box.");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const closeApp = menu(page, "Contacts").getByRole("menuitem", { name: "Close app" });
  await expect(closeApp).toBeVisible();
  await page.mouse.up();
  // The press and hold opened the menu; it didn't also switch.
  await expect(button).toHaveAttribute("aria-current", "page");
  await closeApp.click();
  await expect(bar(page)).toHaveCount(0);
});

test("a computer minimised is a small card while the person chats, and opening another chat's puts it away", async ({ page }) => {
  const knex = connectTestDb();
  const chatIds: string[] = [];
  cleanup.after(async () => {
    if (page.url() !== "about:blank") await page.goto("about:blank");
    // Through the server first, so the computers it woke go to sleep with the chats; the rows go either way.
    for (const chatId of chatIds) {
      await (await homeApi(page)).answer("DELETE", `/chats/${chatId}`).catch(() => null);
      await knex("conversations").where({ id: chatId }).del();
    }
    await knex.destroy();
  });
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
    await shell.chatChip(page, title).click();
    const details = shell.details(page, "Chat details");
    await details.getByRole("tab", { name: "Computer", exact: true }).click();
    await details.getByRole("region", { name: "This chat's computer" }).getByRole("button", { name: "Watch", exact: true }).click();
    // The computer is off: Watch asks to turn it on first (D-336).
    await page.getByRole("dialog", { name: "Turn it on to watch?" }).getByRole("button", { name: "Turn on", exact: true }).click();
  };
  const live = () => page.getByRole("dialog", { name: "This chat's computer" });

  await openShell(page, `?chat=${chatIds[0]}`);
  await watch(errands);
  await expect(live().getByText(/^Run by Otto · /u)).toBeVisible();
  await live().getByRole("button", { name: "Make small" }).click();
  // The small card, a region named as the chat details' Computer tab is, but with its Restore.
  const card = page.getByRole("region", { name: "This chat's computer" }).filter({ has: page.getByRole("button", { name: "Restore the live view" }) });
  // What the person is doing with it, on its bar (the screen under it says so too, for a screen reader).
  await expect(card.getByRole("button", { name: "Move the small view: drag it, or use the arrow keys" })).toContainText("Watching");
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
  await live().getByRole("button", { name: "Make small" }).click();

  // Another chat's computer opens in its place: one at a time.
  await shell.chatRow(page, garden).click();
  await watch(garden);
  await expect(live()).toBeVisible();
  await expect(live().getByText(/^Run by Vera · /u)).toBeVisible();
  await expect(live()).toHaveCount(1);
  await expect(card).toHaveCount(0);
  // Escape closes the view, watching, and leaves the computer on.
  await page.keyboard.press("Escape");
  await expect(live()).toHaveCount(0);
  await expect(card).toHaveCount(0);
});

test("in BotApp Center, a tile's App menu opens the menu and doesn't open the app", async ({ page }) => {
  await noAppsOpen(page, { apps: true });
  await page.getByRole("button", { name: "App menu: Orders" }).click();
  await expect(menu(page, "App menu: Orders").getByRole("menuitem")).toHaveText(["Pin to sidebar", "Rename", "Change picture", "Remove app"]);
  await expect(page).toHaveURL(new RegExp(`${HOME}/apps$`, "u"));
  await expect(page.locator('[data-testid^="switcher-frame-"]')).toHaveCount(0);
});

test("in BotApp Center, a Ctrl+click on a tile opens the app's address in a new tab and BotApp Center stays", async ({ page }) => {
  await noAppsOpen(page, { apps: true });
  const opened = page.context().waitForEvent("page");
  await page.getByTestId("app-tile-orders").click({ modifiers: ["ControlOrMeta"] });
  const tab = await opened;
  await expect(tab).toHaveURL(new RegExp(`${HOME}/apps/orders$`, "u"));
  await expect(page).toHaveURL(new RegExp(`${HOME}/apps$`, "u"));
  await expect(page.locator('[data-testid^="switcher-frame-"]')).toHaveCount(0);
  await tab.close();
});

test("an app open in the bar and removed in BotApp Center is gone from the bar when the home comes back", async ({ page }) => {
  // The removed app's frame, loaded with the home before the bar drops it, may ask for it once.
  expectRefusal(`404 GET /api${HOME}/apps/second-report`);
  let removed = false;
  cleanup.after(async () => {
    if (removed) await (await homeApi(page)).answer("POST", "/apps/retired/second-report/bring-back").catch(() => null);
  });
  await noAppsOpen(page, { apps: true });
  await page.getByTestId("app-tile-second-report").click();
  await expect(bar(page).getByTestId("switcher-second-report")).toHaveAttribute("aria-current", "page");

  await page.goto(`${HOME}/apps`);
  await page.getByRole("button", { name: "App menu: Second report" }).click();
  await menu(page, "App menu: Second report").getByRole("menuitem", { name: "Remove app" }).click();
  const question = shell.question(page, "Remove Second report?");
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Remove app", exact: true }).click();
  await expect(said(page, "Second report is removed")).toHaveText("Second report is removed. Bring it back any time from Removed.");
  removed = true;

  await openShell(page);
  await expect.poll(() => kept(page)).toEqual({ apps: [], active: "", beside: "" });
  await expect(bar(page)).toHaveCount(0);

  // As it was: back from BotApp Center's Removed.
  await page.goto(`${HOME}/apps`);
  const removedChip = page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Removed" });
  await removedChip.click();
  await expect(removedChip).toHaveAttribute("aria-pressed", "true");
  await page.locator('[data-removed="second-report"]').getByRole("button", { name: "Bring back" }).click();
  await expect(said(page, "Second report is back")).toHaveText("Second report is back.");
  removed = false;
});

/**
 * `run` with the person's chat with the Orders app's bot (D-147) holding a message of theirs, which a row showing its
 * chat's last words would show: made as the app's chat button makes it, once the home's main bot is there, when they had
 * none. The message goes afterwards, and the chat too when this made it.
 */
async function withOrdersChat(page: Page, run: (said: string) => Promise<void>) {
  const knex = connectTestDb();
  let chatId = "";
  let made = false;
  let message = "";
  cleanup.after(async () => {
    if (page.url() !== "about:blank") await page.goto("about:blank").catch(() => null);
    if (message) await knex("messages").where({ id: message }).del();
    if (made) await knex("conversations").where({ id: chatId }).del();
    await knex.destroy();
  });
  await openShell(page);
  const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
  const [homeId, me] = [String(home.id), String(home.owner_user_id)];
  const api = await homeApi(page);
  const orders = (await api.get("/apps")).apps.find((app: { slug: string }) => app.slug === "orders");
  const had = await knex("conversations").where({ bot_app_id: String(orders.id), made_by: me }).first("id");
  await expect.poll(async () => (await api.answer("POST", "/apps/orders/bot-chat")).status(), { message: "the home's main bot takes the Orders app's chat" }).toBe(200);
  chatId = String((await api.post("/apps/orders/bot-chat")).chat.id);
  made = !had;
  const said = `Order more paper ${Date.now().toString(36)}`;
  message = await seedMessage(knex, { homeId, chatId, userId: me, body: { text: said } });
  await run(said);
}

// One rule, the row's words (sidebarApps.vitest.js proves the rows it lists): the sidebar on a computer, then the drawer
// on a phone, on one chat made for both.
test("the sidebar's Apps rows show each app's name alone, not its chat's last words, on a computer and in a phone's drawer", async ({ page }) => {
  await withOrdersChat(page, async (said) => {
    await noAppsOpen(page);
    // Orders isn't pinned: its row is there for its chat.
    await expect(shell.appRow(page, "Orders")).toHaveText("Orders");
    await expect(shell.section(page, "Apps")).not.toContainText(said);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Your chats" }).first().click();
    await expect(shell.appRow(page, "Orders")).toHaveText("Orders");
    await expect(shell.section(page, "Apps")).not.toContainText(said);
  });
});
