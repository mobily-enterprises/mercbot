import { HOME, cleanupAfterEach, connectTestDb, deleteBot, expect, homeApi, test } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";

test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

// A calendar adds as a list does, with its floating button (library.js), and an app's dialog gives focus back to what
// opened it when it closes (AppDialog.vue), so someone on the keyboard keeps their place: Tab to Add a plan, Enter opens
// its form, Escape closes it, and Add a plan has focus again. The calendar is a Family calendar installed for the test
// and taken away after it, with the table and the bot its install brought (tests/support/homeAdditions.mjs).
test("a calendar's Add a plan opens its form from the keyboard, and closing it gives focus back to the button", async ({ page }) => {
  const knex = connectTestDb();
  cleanup.after(() => knex.destroy());
  const additions = await homeAdditions(knex);
  cleanup.after(async () => {
    // Off the app first, so its open page isn't left reading an app that's gone (an add form's link field searches 300 ms
    // after it's filled), before the bot the calendar's install brought is deleted.
    if (page.url() !== "about:blank") await page.goto("about:blank");
    for (const id of (await additions.made(knex)).bots) await deleteBot(page, id);
    await additions.remove(knex);
  });
  // Installed, it is published at once (D-293), its own tests passing, and opens live.
  const { app, published, publishError } = await (await homeApi(page)).post("/apps-templates/family_calendar/install", { again: true });
  expect(published, publishError).toBe(true);
  await page.goto(`${HOME}/apps/${app.slug}`);
  const add = page.getByRole("button", { name: "Add a plan" });
  await expect(add).toBeVisible();
  await add.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog").filter({ hasText: "Add a plan" });
  await expect(dialog.getByLabel("Title")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(add).toBeFocused();
});

// An add form open as the window crosses a phone's width and back (a tablet turned): the dialog fills the phone's screen
// there (D-167) and is the basic one again wider, and it stays open throughout with what was typed (AppFrame.vue keeps the
// screen on show, AppDialog.vue the form in it). To-dos is installed for the test and taken away after it.
test("an open add form keeps what was typed as the window crosses a phone's width and back", async ({ page }) => {
  const knex = connectTestDb();
  cleanup.after(() => knex.destroy());
  const additions = await homeAdditions(knex);
  cleanup.after(async () => {
    // Off the app first, so its open page isn't left reading an app that's gone (an add form's link field searches 300 ms
    // after it's filled; To-dos brings no bot, whose deleteBot would leave the page).
    if (page.url() !== "about:blank") await page.goto("about:blank");
    for (const id of (await additions.made(knex)).bots) await deleteBot(page, id);
    await additions.remove(knex);
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  // Installed, it is published at once (D-293), its own tests passing, and opens live.
  const { app, published, publishError } = await (await homeApi(page)).post("/apps-templates/todos/install", { again: true });
  expect(published, publishError).toBe(true);
  await page.goto(`${HOME}/apps/${app.slug}`);
  await page.getByRole("button", { name: "Add a to-do" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "Add a to-do" });
  // The dialog's card: the element with its role spans the overlay.
  const width = () => dialog.locator(".v-card").first().evaluate((element) => Math.round(element.getBoundingClientRect().width));
  await dialog.getByLabel("Title").fill("Buy compost");
  await expect.poll(width, "the basic dialog, at most 560 wide").toBe(560);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(width, "a long form fills the phone's screen").toBe(390);
  await expect(dialog.getByLabel("Title")).toHaveValue("Buy compost");
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(width, "the basic dialog again").toBe(560);
  await expect(dialog.getByLabel("Title")).toHaveValue("Buy compost");
});
