import { HOME, botNamed, connectTestDb, expect, expectRefusal, holdDraftReads, openShell, shell, test, type Page, keepShot } from "./harness";
import { makeOwnViews } from "../support/ownViews.mjs";

// Views (D-55), on the Test Preview target. The file makes its own views in the fixtures' home and removes them when
// it ends (tests/support/ownViews.mjs), so it changes nothing another spec reads: a table of people, a card in Vera's
// direct chat with the person (D-112) for "Contacts by stage", an "Everyone's stages" in two versions and a "One
// contact" with a parameter, all seen by everyone in the home (D-66); a Reports app shares the second and keeps a copy
// of it; a Second report shares it too. Each is named with the run's tag. Vera's card keeps the view in her Library,
// and search finds it. The tests run in order and change that data (people added, a version restored, the copy
// updated, a view retired and brought back). Run with:
// vibe64-helper playwright --target test-app test tests/e2e/views.spec.ts
test.describe.configure({ mode: "serial" });
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

let own: Awaited<ReturnType<typeof makeOwnViews>>;
test.beforeAll(async () => {
  const knex = connectTestDb();
  try {
    own = await makeOwnViews(knex, Date.now().toString(36));
  } finally {
    await knex.destroy();
  }
});
test.afterAll(async () => {
  if (!own) return;
  const knex = connectTestDb();
  try {
    await own.remove(knex);
  } finally {
    await knex.destroy();
  }
});

/** Vera's direct chat, opened from its row in the sidebar's chat list. */
async function vera(page: Page) {
  await openShell(page);
  await shell.chatRow(page, "Vera").click();
  await expect(shell.chat(page).getByRole("button", { name: "Vera details" })).toBeVisible();
}

/** The file's own people (its table), each with their stage. */
async function contacts(page: Page) {
  const response = await page.request.get(`/api${HOME}/app-data/tables/${own.table}/records?size=200`);
  expect(response.ok()).toBe(true);
  const { table, records } = await response.json();
  const field = (key: string) => table.fields.find((entry: { key: string }) => entry.key === key).id;
  return records.map((record: Record<string, unknown>) => ({ name: record[field("name")], stage: record[field("stage")] }));
}

async function addContact(page: Page, name: string) {
  const other = await page.context().newPage();
  await other.goto(`${HOME}/apps/data/${own.table}`);
  await other.getByRole("button", { name: "New record" }).click();
  await other.getByRole("textbox", { name: /Name/u }).fill(name);
  await other.getByRole("button", { name: "Save" }).click();
  await expect(other.getByRole("row", { name: new RegExp(name, "u") })).toBeVisible();
  await other.close();
}

test("a view's card opens it, and it shows a change made elsewhere without a reload", async ({ page }, testInfo) => {
  await vera(page);
  const card = page.getByRole("button", { name: `Open view ${own.mine.title}` });
  await expect(card).toContainText("How many contacts at each stage");
  await expect(card.getByText("Total").first()).toBeVisible();
  await keepShot(page, testInfo.outputPath("card.png"));
  await card.click();

  const viewer = page.getByRole("dialog", { name: own.mine.title });
  const total = viewer.locator(".app-node--totals").first();
  await expect(total).toContainText("Total");
  await expect(viewer.locator("tbody tr")).toHaveCount(2);
  const before = Number(await total.locator("strong").last().innerText());
  expect(before).toBe((await contacts(page)).length);
  await keepShot(page, testInfo.outputPath("viewer.png"));

  await addContact(page, "Zoe Live");
  await expect(total.locator("strong").last()).toHaveText(String(before + 1));
  await expect(viewer.locator("tbody tr").first()).toContainText("Zoe Live");
  await expect(viewer.getByRole("button", { name: "Ask Vera" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Only me" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Everyone in the home" })).toHaveCount(0);
});

test("the Library keeps the view and search finds it", async ({ page }) => {
  await vera(page);
  // In a direct chat Details is the bot's card.
  await shell.chat(page).getByRole("button", { name: "Vera details" }).click();
  const details = shell.details(page, "Vera's card");
  await details.getByRole("tab", { name: "Library" }).click();
  await details.getByText(own.mine.title).click();
  const viewer = page.getByRole("dialog", { name: own.mine.title });
  await expect(viewer.getByText("Total").first()).toBeVisible();
  await viewer.getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Search", exact: true }).click();
  const palette = page.getByRole("dialog", { name: "Search" });
  await palette.getByRole("combobox", { name: "Search" }).fill(own.mine.title);
  await palette.getByRole("option").filter({ hasText: own.mine.title }).click();
  await expect(page.getByRole("dialog", { name: own.mine.title }).getByText("Total").first()).toBeVisible();
});

test("an app shows a shared view and its own copy, and asks before the copy takes a change", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps/${own.reports.slug}`);
  const charts = page.locator(".app-node--view");
  await expect(charts).toHaveCount(2);
  await expect(charts.nth(0).locator(".app-node--totals strong").last()).toBeVisible();
  await expect(charts.nth(1).locator(".app-node--totals strong").last()).toBeVisible();
  await keepShot(page, testInfo.outputPath("reports.png"));

  // A parameter comes from the screen around the view.
  await page.locator(".app-list .v-list-item", { hasText: "Ben Okafor" }).first().click();
  await expect(page.getByText("Their stage")).toBeVisible();
  const ben = (await contacts(page)).find((person: { name: string }) => person.name === "Ben Okafor");
  // On an expanded window the Reports screen it was opened from stays beside it, its two views too (list-detail, D-170).
  await expect(page.locator(".app-frame__main .app-node--view")).toContainText(ben.stage);

  // An app's shared view stays live on its screen too, while it's open. Moving in an app replaces its history entry
  // (D-123), so Back would leave the app: the screen is opened again.
  await page.goto(`${HOME}/apps/${own.reports.slug}`);
  const shared = page.locator(".app-node--view").first();
  await expect(shared.locator(".app-node--totals strong").last()).toBeVisible();
  const count = Number(await shared.locator(".app-node--totals strong").last().innerText());
  await addContact(page, "Yara Embedded");
  await expect(shared.locator(".app-node--totals strong").last()).toHaveText(String(count + 1));
  await expect(page.locator(".app-node--view").nth(1).locator(".app-node--totals strong").last()).toHaveText(String(count + 1));

  // Restoring an older version of the view is a change: a newer version number.
  await page.goto(`${HOME}/apps/${own.everyones.slug}`);
  await page.getByRole("button", { name: "Versions" }).click();
  await page.locator(".v-overlay--active .v-list-item").filter({ hasText: "Version 1" }).getByRole("button", { name: "Restore" }).click();
  await expect(page.locator(".v-overlay--active")).toHaveCount(0);

  await page.goto(`${HOME}/apps/${own.reports.slug}`);
  const asking = page.getByText(`"${own.everyones.title}" has changed since this app copied it.`);
  await expect(asking).toBeVisible();
  // Not now: it stays quiet for this version, through a reload.
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(asking).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".app-node--view")).toHaveCount(2);
  await expect(asking).toHaveCount(0);
  // This browser forgetting it (its storage cleared), the app asks again.
  await page.evaluate(() => window.localStorage.removeItem("mercbot.view-copies-skipped"));
  await page.reload();
  await expect(asking).toBeVisible();
  // The question is one line above the app, which still shows.
  expect((await asking.boundingBox())?.y).toBeLessThan(200);
  await expect(page.locator(".app-node--view")).toHaveCount(2);
  await keepShot(page, testInfo.outputPath("asking.png"));
  await page.getByRole("button", { name: "Update" }).click();
  await expect(page).toHaveURL(/version=draft/u);
  await expect(page.getByRole("button", { name: "Publish" })).toBeVisible();
  await expect(page.locator(".app-node--view")).toHaveCount(2);
  // In the draft, the copy (a screen of this app) reads the practice data (D-71), which Reset and Publish clear: the page
  // drops the copy's reads still on their way, and after Reset the copy reads the fresh practice data.
  const copyReads = (read: Record<string, unknown>) => read.screen !== "home";
  const readsAtReset = await holdDraftReads(page, `**/api${HOME}/apps/${own.reports.slug}/query`, copyReads);
  await page.reload();
  await expect.poll(() => readsAtReset.held(), "the copy's reads are on their way").toBeGreaterThan(0);
  readsAtReset.stopHolding();
  await page.locator(".app-frame__draft").getByRole("button", { name: "Reset" }).click();
  await expect(page.locator(".v-snackbar__content")).toHaveText("Practice data reset: it's a fresh copy of the live records.");
  expect(await readsAtReset.release(), "the copy's reads of the practice data Reset cleared, still waited for").toBe(0);
  await expect(page.locator(".app-node--view").nth(1).locator(".app-node--totals strong").last()).toHaveText(String(count + 1));
  const readsAtPublish = await holdDraftReads(page, `**/api${HOME}/apps/${own.reports.slug}/query`, copyReads);
  await page.reload();
  await expect.poll(() => readsAtPublish.held(), "the copy's reads are on their way").toBeGreaterThan(0);
  readsAtPublish.stopHolding();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page).not.toHaveURL(/version=draft/u);
  expect(await readsAtPublish.release(), "the copy's reads of the draft, still waited for").toBe(0);
  await expect(asking).toHaveCount(0);

  await page.goto(`${HOME}/apps/${own.second.slug}`);
  await expect(page.locator(".app-node--view .app-node--totals")).toBeVisible();
});

test("on a phone the card, the viewer and its actions all fit", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`${HOME}/apps/${own.mine.slug}`);
  await expect(page.getByText("Total").first()).toBeVisible();
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(await overflow()).toBeLessThanOrEqual(1);
  await keepShot(page, testInfo.outputPath("phone-page.png"));
  // A link naming a bot (?bot=) opens the person's direct chat with it.
  await page.goto(`${HOME}?bot=${(await botNamed(page, "Vera")).id}`);
  const card = page.getByRole("button", { name: `Open view ${own.mine.title}` });
  await card.scrollIntoViewIfNeeded();
  await expect(card.getByText("Total").first()).toBeVisible();
  await card.click();
  const viewer = page.getByRole("dialog", { name: own.mine.title });
  await expect(viewer.getByText("Total").first()).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Close" })).toBeInViewport();
  await expect(viewer.getByRole("button", { name: "Versions" })).toBeInViewport();
  await keepShot(page, testInfo.outputPath("phone-viewer.png"));
});

test("a view shared by an app can't be retired; one that isn't can", async ({ page }) => {
  expectRefusal(`409 POST /api${HOME}/apps/${own.everyones.slug}/retire`, `404 GET /api${HOME}/apps/${own.mine.slug}`, `404 GET /api${HOME}/apps/${own.mine.slug}/part?look=1`);
  await page.goto(`${HOME}/apps/${own.everyones.slug}`);
  await page.getByRole("button", { name: "Retire this view" }).click();
  await page.locator(".v-overlay--active").getByRole("button", { name: "Retire" }).click();
  await expect(page.locator(".v-snackbar__content")).toContainText("shows this view");

  await page.goto(`${HOME}/apps/${own.mine.slug}`);
  await page.getByRole("button", { name: "Retire this view" }).click();
  await page.locator(".v-overlay--active").getByRole("button", { name: "Retire" }).click();
  await expect(page).toHaveURL(/\/apps$/u);
  await expect(page.getByText(own.mine.title, { exact: true })).toHaveCount(0);

  // Its old card says so, and so does its address, instead of an error page or a spinner.
  await vera(page);
  await expect(page.getByRole("button", { name: `Open view ${own.mine.title}` }).getByText("This view was retired")).toBeVisible();
  await page.goto(`${HOME}/apps/${own.mine.slug}`);
  await expect(page.getByText("There's no app or view at this address in this home.")).toBeVisible();

  // Nothing is deleted (D-62): it comes back from the Apps area's Removed, with the apps removed (D-149), as it was.
  await page.goto(`${HOME}/apps`);
  await page.getByRole("radio", { name: "Removed" }).or(page.locator(".v-chip", { hasText: "Removed" })).first().click();
  await page.locator(`[data-removed="${own.mine.slug}"]`).getByRole("button", { name: "Bring back" }).click();
  await expect(page.locator(".v-snackbar__content")).toContainText(`${own.mine.title} is back`);
  await expect(page.getByText(own.mine.title, { exact: true })).toBeVisible();
  await page.goto(`${HOME}/apps/${own.mine.slug}`);
  await expect(page.getByRole("button", { name: "Retire this view" })).toBeVisible();
});
