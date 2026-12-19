import { HOME, connectTestDb, expect, homeApi, keepShot, openShell, shotPath, test, type Page } from "./harness";
import { KEPT, bar, kept } from "./appBar";
import { homeAdditions } from "../support/homeAdditions.mjs";
import type { Knex } from "knex";

// An app open in the bar takes its new version (D-202, amended 2026-12-07; the owner: an updated app still showed the
// old one). To-dos, installed from its template and published, is open on its own screen; its new versions are published
// as the Builder leaves them, a draft saved and then published through the API, each naming its Lists screen anew in
// the app's navigation. On show with nothing typed, the open app reloads in place; with an Add form half filled it keeps
// it and offers Reload; hidden behind the chats its frame goes, and the next tap on its icon shows the new version. Each
// behaviour is done once, with one publish, on a 390 px phone; on a 1280 px computer (the page resized in place) what it
// shows is checked: the new version, and the banner over the form kept. The app is installed once for the file: a
// template installed again in the same test database after its tables were taken away fails its own tests as it's
// published (the server still knows the tables it had). Each test takes the app as it finds it, its Lists screen named
// as its live version names it. The app, its tables and its versions are taken away when the file ends
// (tests/support/homeAdditions.mjs). Runs on the Test Preview target:
// vibe64-helper playwright --target test-app test tests/e2e/app-update-open.spec.ts
test.use({ apiGuard: true });

/**
 * A new live version of app `slug`, as the Builder makes one: a draft like the live version, its Lists screen named
 * `label` in the app's navigation, saved and then published as a person publishes it (POST /publish).
 */
async function publishNamingLists(knex: Knex, api: Awaited<ReturnType<typeof homeApi>>, slug: string, label: string) {
  const { id: homeId } = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first("id");
  const app = await knex("apps").where({ workspace_id: homeId, slug }).first("id", "live_version_id");
  const live = await knex("app_versions").where({ id: app.live_version_id }).first("definition");
  const items = live.definition.navigation.items.map((item: { screen: string }) => (item.screen === "lists" ? { ...item, label } : item));
  const definition = { ...live.definition, navigation: { ...live.definition.navigation, items } };
  const [draft] = await knex("app_versions").insert({ app_id: app.id, workspace_id: homeId, definition, summary: `Lists named ${label}` }).returning("id");
  await knex("apps").where({ id: app.id }).update({ draft_version_id: draft.id });
  await api.post(`/apps/${slug}/publish`, {});
}

/** What app `slug`'s live version names its Lists screen in its navigation. */
async function listsName(knex: Knex, slug: string) {
  const { id: homeId } = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first("id");
  const app = await knex("apps").where({ workspace_id: homeId, slug }).first("live_version_id");
  const live = await knex("app_versions").where({ id: app.live_version_id }).first("definition");
  return String(live.definition.navigation.items.find((item: { screen: string }) => item.screen === "lists").label);
}

const WIDTHS = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];

let knex: Knex;
let additions: Awaited<ReturnType<typeof homeAdditions>>;
let app: { slug: string; name: string };

test.beforeAll(async ({ browser }) => {
  knex = connectTestDb();
  additions = await homeAdditions(knex);
  const page = await browser.newPage();
  try {
    const api = await homeApi(page);
    // Installed, it is published at once (D-293).
    const installed = await api.post("/apps-templates/todos/install", { again: true });
    expect(installed.published, installed.publishError).toBe(true);
    app = installed.app;
  } finally {
    await page.close();
  }
});

test.afterAll(async () => {
  await additions?.remove(knex);
  await knex?.destroy();
});

test.afterEach(async ({ page }) => {
  // Off the app first, so its open page isn't left reading an app that's being changed.
  await page.goto("about:blank");
});

/**
 * The shell with the app open on its own screen above the bar as the page starts, on this device, once the page hears
 * the server's news; its frame, and its words by name.
 */
async function openApp(page: Page) {
  await page.setViewportSize(WIDTHS[0]);
  await page.addInitScript(({ key, state }) => {
    if (sessionStorage.getItem(`${key}.seeded`)) return;
    sessionStorage.setItem(`${key}.seeded`, "1");
    localStorage.setItem(key, JSON.stringify(state));
  }, { key: KEPT, state: { apps: [{ slug: app.slug, name: app.name, icon: "", color: "", picture: "", path: `/apps/${app.slug}`, usedAt: 1 }], active: app.slug, beside: "" } });
  const streaming = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/bot-events"));
  await openShell(page);
  await streaming;
  const open = page.frameLocator(`[data-testid="switcher-frame-${app.slug}"]`);
  const named = (label: string) => open.getByText(label, { exact: true }).filter({ visible: true });
  return { open, named, api: await homeApi(page) };
}

test("an open app on show with nothing typed reloads in place to its new version, shown at 390 and 1280 px", async ({ page }) => {
  const { named, api } = await openApp(page);
  const before = await listsName(knex, app.slug);
  await expect(named(before), "at 390px").toBeVisible();
  await publishNamingLists(knex, api, app.slug, "Shelves");
  await expect(named("Shelves"), "at 390px").toBeVisible();
  await expect(named(before), "at 390px").toHaveCount(0);
  await page.setViewportSize(WIDTHS[1]);
  await expect(named("Shelves"), "at 1280px").toBeVisible();
  await expect(named(before), "at 1280px").toHaveCount(0);
});

test("an open app with a form half filled keeps it and offers Reload, which shows the new version, at 390 and 1280 px", async ({ page }) => {
  const { open, named, api } = await openApp(page);
  const before = await listsName(knex, app.slug);
  await expect(named(before), "at 390px").toBeVisible();
  // An Add form half filled: it stays, with what was typed, and the app offers Reload.
  await open.getByRole("button", { name: "Add a to-do" }).click();
  const form = open.getByRole("dialog");
  await form.getByRole("textbox", { name: "Title" }).fill("Buy rope");
  await publishNamingLists(knex, api, app.slug, "Racks");
  const banner = open.getByTestId("app-new-version");
  const said = banner.getByText(`${app.name} was updated. Finish what you're typing, then reload to use the new version.`, { exact: true });
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await expect(said, `at ${size.width}px`).toBeVisible();
    await expect(form.getByRole("textbox", { name: "Title" }), `at ${size.width}px`).toHaveValue("Buy rope");
    await expect(named(before), `at ${size.width}px`).toBeVisible();
  }
  // Back on the phone: the form closed, Reload shows the new version, and the banner goes.
  await page.setViewportSize(WIDTHS[0]);
  await form.getByRole("textbox", { name: "Title" }).press("Escape");
  await expect(form).toHaveCount(0);
  await banner.getByRole("button", { name: "Reload" }).click();
  await expect(named("Racks"), "at 390px").toBeVisible();
  await expect(banner).toHaveCount(0);
  await page.setViewportSize(WIDTHS[1]);
  await expect(named("Racks"), "at 1280px").toBeVisible();
  await expect(banner, "at 1280px").toHaveCount(0);
});

test("an open app hidden behind the chats loses its frame, and the next tap on its icon shows the new version, at 390 and 1280 px", async ({ page }) => {
  const { named, api } = await openApp(page);
  await expect(named(await listsName(knex, app.slug)), "at 390px").toBeVisible();
  await bar(page).getByTestId("switcher-chats").click();
  await publishNamingLists(knex, api, app.slug, "Bins");
  await expect(page.getByTestId(`switcher-frame-${app.slug}`), "at 390px").toHaveCount(0);
  await bar(page).getByTestId(`switcher-${app.slug}`).click();
  await expect(named("Bins"), "at 390px").toBeVisible();
  // At 1280 px the bar's chats and the app's icon switch the same way, and the app shows its new version.
  await page.setViewportSize(WIDTHS[1]);
  await expect(named("Bins"), "at 1280px").toBeVisible();
  await bar(page).getByTestId("switcher-chats").click();
  await expect(bar(page).getByTestId("switcher-chats"), "at 1280px").toHaveAttribute("aria-current", "page");
  await bar(page).getByTestId(`switcher-${app.slug}`).click();
  await expect(named("Bins"), "at 1280px").toBeVisible();
});

// The bar shows an open app as the home's apps now are (bug 61: renamed, it kept the name it was opened with). Renamed
// through the API as its Rename does, then the page loaded again, which reads the home's apps: the bar's button and what
// the device keeps wear the new name. The app's own name is put back afterwards, as the other tests read it.
test("an open app renamed shows its new name in the bar once the home's apps are read again", async ({ page }, testInfo) => {
  const { api } = await openApp(page);
  const button = bar(page).getByTestId(`switcher-${app.slug}`);
  await expect(button).toHaveAttribute("aria-label", `${app.name}. Press and hold for more`);
  const renamed = `${app.name} at home`;
  try {
    await api.put(`/apps/${app.slug}/name`, { name: renamed });
    await page.reload();
    await expect(button).toHaveAttribute("aria-label", `${renamed}. Press and hold for more`);
    await expect.poll(async () => (await kept(page)).apps.map((open: { name: string }) => open.name)).toEqual([renamed]);
    await keepShot(page, shotPath(testInfo, "app-bar-renamed.png"));
  } finally {
    await api.put(`/apps/${app.slug}/name`, { name: app.name });
  }
});
