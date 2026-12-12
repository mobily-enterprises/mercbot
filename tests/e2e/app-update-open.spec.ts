import { HOME, connectTestDb, expect, homeApi, openShell, test, type Page } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";
import type { Knex } from "knex";

// An app open in the bar takes its new version (D-202, amended 2026-12-07; the owner: an updated app still showed the
// old one). To-dos, installed from its template and published, is open on its own screen; its new versions are published
// as the Builder leaves them, a draft saved and then published through the API, each naming its Lists screen anew in
// the app's navigation. On show with nothing typed, the open app reloads in place; with an Add form half filled it keeps
// it and offers Reload; hidden behind the chats its frame goes, and the next tap on its icon shows the new version. On a
// 390 px phone and a 1280 px computer. The app, its tables and its versions are taken away when the test ends
// (tests/support/homeAdditions.mjs). Runs on the Test Preview target: vibe64-helper playwright --target test-app test
// tests/e2e/app-update-open.spec.ts
test.use({ apiGuard: true });

const KEPT = `mercbot.openApps.${HOME.split("/").pop()}`;
const bar = (page: Page) => page.getByRole("navigation", { name: "App switcher" });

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

// At each width in turn, the names its Lists screen is given: on show, with a form half filled, and while hidden.
const ROUNDS = [
  { width: 390, height: 844, names: ["Shelves", "Racks", "Bins"] },
  { width: 1280, height: 800, names: ["Crates", "Boxes", "Trays"] }
];

// One app for both widths: a template installed again in the same test database after its tables were taken away
// fails its own tests as it's published (the server still knows the tables it had).
test("an open app reloads to its new version, offers Reload while a form is half filled, and shows the new version on the next tap after being hidden, at 390 and 1280 px", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: ROUNDS[0].width, height: ROUNDS[0].height });
  const knex = connectTestDb();
  const additions = await homeAdditions(knex);
  try {
    const api = await homeApi(page);
    // Installed, it is published at once (D-293).
    const { app, published, publishError } = await api.post("/apps-templates/todos/install", { again: true });
    expect(published, publishError).toBe(true);
    // Open on its own screen above the bar as the page starts, on this device.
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
    let before = "Lists";
    for (const { width, height, names: [onShow, typing, hidden] } of ROUNDS) {
      await page.setViewportSize({ width, height });
      await expect(named(before), `at ${width}px`).toBeVisible();

      // On show, nothing typed: it reloads in place, on the same screen.
      await publishNamingLists(knex, api, app.slug, onShow);
      await expect(named(onShow), `at ${width}px`).toBeVisible();
      await expect(named(before), `at ${width}px`).toHaveCount(0);

      // An Add form half filled: it stays, with what was typed, and the app offers Reload.
      await open.getByRole("button", { name: "Add a to-do" }).click();
      const form = open.getByRole("dialog");
      await form.getByRole("textbox", { name: "Title" }).fill("Buy rope");
      await publishNamingLists(knex, api, app.slug, typing);
      const banner = open.getByTestId("app-new-version");
      await expect(banner.getByText(`${app.name} was updated. Finish what you're typing, then reload to use the new version.`, { exact: true }), `at ${width}px`).toBeVisible();
      await expect(form.getByRole("textbox", { name: "Title" })).toHaveValue("Buy rope");
      await expect(named(onShow), `at ${width}px`).toBeVisible();
      await form.getByRole("textbox", { name: "Title" }).press("Escape");
      await expect(form).toHaveCount(0);
      await banner.getByRole("button", { name: "Reload" }).click();
      await expect(named(typing), `at ${width}px`).toBeVisible();
      await expect(banner).toHaveCount(0);

      // Hidden behind the chats, its frame goes; the next tap on its icon shows the new version.
      await bar(page).getByTestId("switcher-chats").click();
      await publishNamingLists(knex, api, app.slug, hidden);
      await expect(page.getByTestId(`switcher-frame-${app.slug}`), `at ${width}px`).toHaveCount(0);
      await bar(page).getByTestId(`switcher-${app.slug}`).click();
      await expect(named(hidden), `at ${width}px`).toBeVisible();
      before = hidden;
    }
  } finally {
    // Off the app first, so its open page isn't left reading an app that's gone.
    await page.goto("about:blank");
    await additions.remove(knex);
    await knex.destroy();
  }
});
