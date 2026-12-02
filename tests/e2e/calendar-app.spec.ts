import { HOME, connectTestDb, expect, homeApi, test } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";

// The Calendar app (D-214): an event of its own is on Today and the agenda, and its page's Change saves a new title
// (a local event changes here; a linked one would change in Google first, which the template's script tests prove).
// The app, its events and anything else it brought are taken away when the test ends (tests/support/homeAdditions.mjs).
// Runs on the Test Preview target: vibe64-helper playwright --target test-app test tests/e2e/calendar-app.spec.ts
test.use({ apiGuard: true });

test("an event of the home's own shows on Today and the agenda, and Change saves a new title", async ({ page }) => {
  test.setTimeout(90_000);
  const knex = connectTestDb();
  const additions = await homeAdditions(knex);
  try {
    const api = await homeApi(page);
    const { app } = await api.post("/apps-templates/calendar/install", { again: true });
    await api.post(`/apps/${app.slug}/publish`, {});
    // Now, so the event is on Today whatever the hour the test runs at and whatever the home's time zone (an hour from
    // now is tomorrow after 23:00).
    const soon = new Date();
    const answer = await api.post("/app-data/tables/events/records", {
      values: { title: "Dentist", starts: soon.toISOString(), ends: new Date(soon.getTime() + 30 * 60 * 1000).toISOString(), status: "Confirmed" }
    });
    const event = answer.record ?? answer;

    await page.goto(`${HOME}/apps/${app.slug}/day`);
    await expect(page.getByRole("main").getByText("Dentist", { exact: true }).filter({ visible: true }).first()).toBeVisible();
    await page.goto(`${HOME}/apps/${app.slug}/upcoming`);
    await page.getByRole("main").getByText("Dentist", { exact: true }).filter({ visible: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/apps/${app.slug}/event/${event.id}(\\?|$)`, "u"));
    // The event's own Change, in the bar over its page; App details' closed drawer has a Change of its own (the app's
    // picture), inert while closed.
    await page.getByRole("banner").getByRole("button", { name: "Change", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: /Title/u }).fill("Dentist at the new clinic");
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Changed.")).toBeVisible();
    await expect(page.getByRole("main").getByText("Dentist at the new clinic").filter({ visible: true }).first()).toBeVisible();
  } finally {
    // Off the app first, so its open page isn't left reading an app that's gone.
    await page.goto("about:blank");
    await additions.remove(knex);
    await knex.destroy();
  }
});
