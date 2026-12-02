import { HOME, connectTestDb, deleteBot, expect, homeApi, test } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";

// A calendar adds as a list does, with its floating button (library.js), and an app's dialog gives focus back to what
// opened it when it closes (AppDialog.vue), so someone on the keyboard keeps their place: Tab to Add a plan, Enter opens
// its form, Escape closes it, and Add a plan has focus again. The calendar is a Family calendar installed for the test
// and taken away after it, with the table and the bot its install brought (tests/support/homeAdditions.mjs).
test("a calendar's Add a plan opens its form from the keyboard, and closing it gives focus back to the button", async ({ page }) => {
  const knex = connectTestDb();
  const additions = await homeAdditions(knex);
  try {
    const { app } = await (await homeApi(page)).post("/apps-templates/family_calendar/install", { again: true });
    await page.goto(`${HOME}/apps/${app.slug}?version=draft`);
    const add = page.getByRole("button", { name: "Add a plan" });
    await expect(add).toBeVisible();
    await add.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog").filter({ hasText: "Add a plan" });
    await expect(dialog.getByLabel("Title")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(add).toBeFocused();
  } finally {
    for (const id of (await additions.made(knex)).bots) await deleteBot(page, id);
    await additions.remove(knex);
    await knex.destroy();
  }
});
