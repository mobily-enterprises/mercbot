import { HOME, expect, homeApi, test } from "./harness";

// A calendar adds as a list does, with its floating button (library.js), and an app's dialog gives focus back to what
// opened it when it closes (AppDialog.vue), so someone on the keyboard keeps their place: Tab to Add a plan, Enter opens
// its form, Escape closes it, and Add a plan has focus again.
test("a calendar's Add a plan opens its form from the keyboard, and closing it gives focus back to the button", async ({ page }) => {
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
});
