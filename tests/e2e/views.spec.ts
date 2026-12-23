import type { Locator } from "@playwright/test";
import { HOME, botNamed, connectTestDb, expect, expectRefusal, holdDraftReads, openShell, practiceBanner, shell, test, type Page, keepShot } from "./harness";
import { makeOwnViews } from "../support/ownViews.mjs";

// Views (D-55), on the Test Preview target. The file makes its own views in the fixtures' home and removes them when
// it ends (tests/support/ownViews.mjs), so it changes nothing another spec reads: a table of people, a card in Vera's
// direct chat with the person (D-112) for "Contacts by stage", an "Everyone's stages" in two versions and a "One
// contact" with a parameter, all seen by everyone in the home (D-66); a Reports app shares the second and keeps a copy
// of it; a Second report shares it too. Each is named with the run's tag. Vera's card keeps the view in her Library,
// and search finds it. Each test reads what it counts when it runs (the people its views count, read from the table), and
// the one that retires a view brings it back, so none needs another to have run before it. Run with:
// vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/views.spec.ts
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
  await expect(shell.chatChip(page, "Vera")).toBeVisible();
}

/** The file's own people (its table), each with their stage. */
async function contacts(page: Page) {
  const response = await page.request.get(`/api${HOME}/app-data/tables/${own.table}/records?size=200`);
  expect(response.ok()).toBe(true);
  const { table, records } = await response.json();
  const field = (key: string) => table.fields.find((entry: { key: string }) => entry.key === key).id;
  return records.map((record: Record<string, unknown>) => ({ name: record[field("name")], stage: record[field("stage")] }));
}

/** A view's totals in `scope` (a part named by its label, its last line the grand total). */
const totals = (scope: Page | Locator) => scope.getByRole("region", { name: "Contacts by stage", exact: true });
/** The grand total `scope`'s totals end with, once shown. */
const grandTotal = async (scope: Page | Locator) => Number(/ Total (\d+)$/u.exec(await totals(scope).innerText().then((text) => text.replace(/\s+/gu, " ").trim()))?.[1]);
/** Its totals end with the grand total `count`, once they're read. */
const endsWithTotal = (scope: Page | Locator, count: number) => expect.poll(() => grandTotal(scope)).toBe(count);
/** A shared view on an app's screen, named by its title, and the app's copy of one (AppViewPart.vue). */
const sharedView = (page: Page, title: string) => page.getByRole("group", { name: title, exact: true });
const copiedView = (page: Page) => page.getByRole("group", { name: "This app's copy of a view", exact: true });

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
  // Its table's rows of data (the header row has no cells), the two newest by name.
  const rows = viewer.getByRole("row").filter({ has: page.getByRole("cell") });
  await expect(rows).toHaveCount(2);
  const before = (await contacts(page)).length;
  await endsWithTotal(viewer, before);
  await keepShot(page, testInfo.outputPath("viewer.png"));

  await addContact(page, "Zoe Live");
  await endsWithTotal(viewer, before + 1);
  await expect(rows.first()).toContainText("Zoe Live");
  await expect(viewer.getByRole("button", { name: "Ask Vera" })).toBeVisible();
  await expect(viewer.getByRole("button", { name: "Only me" })).toHaveCount(0);
  await expect(viewer.getByRole("button", { name: "Everyone in the home" })).toHaveCount(0);
});

test("the Library keeps the view and search finds it", async ({ page }) => {
  await vera(page);
  // In a direct chat Details is the bot's card.
  await shell.chatChip(page, "Vera").click();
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

/**
 * Views of the test's own (`made`: makeOwnViews' choices, no card), removed when the test ends, so the versions and the
 * Reports app's draft it changes are no other test's: its own tag.
 */
async function ownViewsOfTest(made: { changed?: boolean, drafted?: boolean }) {
  const knex = connectTestDb();
  try {
    const views = await makeOwnViews(knex, `${Date.now().toString(36)}${test.info().workerIndex}`, "you", { card: false, ...made });
    afterTest.push(async () => {
      const db = connectTestDb();
      try {
        await views.remove(db);
      } finally {
        await db.destroy();
      }
    });
    return views;
  } finally {
    await knex.destroy();
  }
}
const afterTest: Array<() => Promise<void>> = [];
test.afterEach(async ({ page }) => {
  // Off the apps first, so the page reads nothing of them while they go.
  if (afterTest.length && page.url() !== "about:blank") await page.goto("about:blank");
  for (const step of afterTest.splice(0)) await step();
});

/** A Reports app's question, over the app, about its copy of `title`. */
const copyQuestion = (page: Page, title: string) => page.getByText(`"${title}" has changed since this app copied it.`);

test("an app shows a shared view and its own copy, each counting every person", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps/${own.reports.slug}`);
  const people = (await contacts(page)).length;
  await endsWithTotal(sharedView(page, own.everyones.title), people);
  await endsWithTotal(copiedView(page), people);
  await keepShot(page, testInfo.outputPath("reports.png"));
});

test("a view's parameter comes from the app's screen around it", async ({ page }) => {
  await page.goto(`${HOME}/apps/${own.reports.slug}`);
  await page.getByRole("listitem").filter({ hasText: "Ben Okafor" }).first().click();
  await expect(page.getByText("Their stage")).toBeVisible();
  const ben = (await contacts(page)).find((person: { name: string }) => person.name === "Ben Okafor");
  // On an expanded window the Reports screen it was opened from stays beside it, its two views too (list-detail, D-170);
  // the person's screen shows its one view, One contact (named with the run's tag), with Ben's stage.
  await expect(page.getByRole("group", { name: /^One contact /u })).toContainText(ben.stage);
});

test("an app's shared view and its copy stay live while it's open: a person added elsewhere counts in both", async ({ page }) => {
  await page.goto(`${HOME}/apps/${own.reports.slug}`);
  const shared = sharedView(page, own.everyones.title);
  await endsWithTotal(shared, (await contacts(page)).length);
  const count = await grandTotal(shared);
  await addContact(page, "Yara Embedded");
  await endsWithTotal(shared, count + 1);
  await endsWithTotal(copiedView(page), count + 1);
});

test("restoring an older version of a view asks first, then makes it a newer live version", async ({ page }) => {
  const views = await ownViewsOfTest({});
  await page.goto(`${HOME}/apps/${views.everyones.slug}`);
  await page.getByRole("button", { name: "Versions" }).click();
  const versions = page.getByRole("dialog", { name: `Versions of ${views.everyones.title}` });
  await expect(versions.getByText("Version 2 (showing)", { exact: true })).toBeVisible();
  await expect(versions.getByText("Version 1", { exact: true })).toBeVisible();
  // Only the version not showing can be restored, and restoring it asks first (74bd44a2).
  await versions.getByRole("button", { name: "Restore" }).click();
  const asked = page.getByRole("dialog", { name: "Restore version 1?" });
  await expect(asked).toContainText("It becomes a new live version; nothing is lost.");
  await asked.getByRole("button", { name: "Restore", exact: true }).click();
  await expect(asked).toBeHidden();
  await expect(versions).toBeHidden();
  await page.getByRole("button", { name: "Versions" }).click();
  await expect(versions.getByText("Version 3 (showing)", { exact: true })).toBeVisible();
});

test("an app whose copied view has changed asks to update it, in one line above the app, which still shows", async ({ page }, testInfo) => {
  const views = await ownViewsOfTest({ changed: true });
  await page.goto(`${HOME}/apps/${views.reports.slug}`);
  const asking = copyQuestion(page, views.everyones.title);
  await expect(asking).toBeVisible();
  // Not now, which skips only this version in this browser, is proved where it is decided (appCopyUpdateSkip.vitest.js).
  expect((await asking.boundingBox())?.y).toBeLessThan(200);
  await expect(sharedView(page, views.everyones.title)).toHaveCount(1);
  await expect(copiedView(page)).toHaveCount(1);
  await keepShot(page, testInfo.outputPath("asking.png"));
});

test("Update puts the view's new version in the app's draft and opens it, both views shown", async ({ page }) => {
  const views = await ownViewsOfTest({ changed: true });
  await page.goto(`${HOME}/apps/${views.reports.slug}`);
  await page.getByRole("button", { name: "Update" }).click();
  await expect(page).toHaveURL(/version=draft/u);
  await expect(page.getByRole("button", { name: "Publish" })).toBeVisible();
  await expect(sharedView(page, views.everyones.title)).toHaveCount(1);
  await expect(copiedView(page)).toHaveCount(1);
});

// In the draft, the copy (a screen of this app) reads the practice data (D-71), which Reset and Publish clear: the page
// drops the copy's reads still on their way.
const copyReads = (read: Record<string, unknown>) => read.screen !== "home";

test("Reset in the draft drops the copy's reads still on their way, and the copy reads the fresh practice data", async ({ page }) => {
  const views = await ownViewsOfTest({ drafted: true });
  const readsAtReset = await holdDraftReads(page, `**/api${HOME}/apps/${views.reports.slug}/query`, copyReads);
  await page.goto(`${HOME}/apps/${views.reports.slug}?version=draft`);
  await expect.poll(() => readsAtReset.held(), "the copy's reads are on their way").toBeGreaterThan(0);
  readsAtReset.stopHolding();
  await practiceBanner(page).getByRole("button", { name: "Reset" }).click();
  await expect(page.getByText("Practice data reset: it's a fresh copy of the live records.", { exact: true })).toBeVisible();
  expect(await readsAtReset.release(), "the copy's reads of the practice data Reset cleared, still waited for").toBe(0);
  await endsWithTotal(copiedView(page), 3);
});

test("Publish drops the draft copy's reads still on their way, and the app asks no more", async ({ page }) => {
  const views = await ownViewsOfTest({ drafted: true });
  const readsAtPublish = await holdDraftReads(page, `**/api${HOME}/apps/${views.reports.slug}/query`, copyReads);
  await page.goto(`${HOME}/apps/${views.reports.slug}?version=draft`);
  await expect.poll(() => readsAtPublish.held(), "the copy's reads are on their way").toBeGreaterThan(0);
  readsAtPublish.stopHolding();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page).not.toHaveURL(/version=draft/u);
  expect(await readsAtPublish.release(), "the copy's reads of the draft, still waited for").toBe(0);
  await expect(sharedView(page, views.everyones.title)).toHaveCount(1);
  await expect(copyQuestion(page, views.everyones.title)).toHaveCount(0);
});

test("a second app shows the same shared view", async ({ page }) => {
  await page.goto(`${HOME}/apps/${own.second.slug}`);
  await expect(totals(sharedView(page, own.everyones.title))).toBeVisible();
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
  await page.getByRole("dialog", { name: `Retire ${own.everyones.title}?` }).getByRole("button", { name: "Retire" }).click();
  // The server's refusal, in its words: the apps that show it, by name (views.js checkNotShared).
  const showing = `${own.reports.name}, ${own.second.name}`;
  await expect(page.getByText(`${showing} shows this view, so it can't be retired. Ask the Builder to take it out of ${showing} first.`, { exact: true })).toBeVisible();

  await page.goto(`${HOME}/apps/${own.mine.slug}`);
  await page.getByRole("button", { name: "Retire this view" }).click();
  await page.getByRole("dialog", { name: `Retire ${own.mine.title}?` }).getByRole("button", { name: "Retire" }).click();
  await expect(page).toHaveURL(/\/apps$/u);
  await expect(page.getByText(own.mine.title, { exact: true })).toHaveCount(0);

  // Its old card says so, and so does its address, instead of an error page or a spinner.
  await vera(page);
  await expect(page.getByRole("button", { name: `Open view ${own.mine.title}` }).getByText("This view was retired")).toBeVisible();
  await page.goto(`${HOME}/apps/${own.mine.slug}`);
  await expect(page.getByText("There's no app or view at this address in this home. An app may have been removed, or a view retired.", { exact: true })).toBeVisible();

  // Nothing is deleted (D-62): it comes back from the Apps area's Removed, with the apps removed (D-149), as it was.
  await page.goto(`${HOME}/apps`);
  await page.getByRole("group", { name: "Show" }).getByRole("button", { name: "Removed" }).click();
  await page.locator(`[data-removed="${own.mine.slug}"]`).getByRole("button", { name: "Bring back" }).click();
  await expect(page.getByText(`${own.mine.title} is back.`, { exact: true })).toBeVisible();
  await expect(page.getByText(own.mine.title, { exact: true })).toBeVisible();
  await page.goto(`${HOME}/apps/${own.mine.slug}`);
  await expect(page.getByRole("button", { name: "Retire this view" })).toBeVisible();
});
