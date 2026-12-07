import { connectTestDb, expect, openShell, shell, test, type Page } from "./harness";
import { startApps } from "../support/appsFeatures.mjs";

// A plain member's Apps (D-35, amended 2026-12-07), on the Test Preview target, at 390 and 1280 px. The home's apps are
// for everyone in it, so a member who never pinned anything sees the home's live apps in the sidebar's Apps section, the
// home's pins first; they open one from there; they get no + (Get BotApps), which is for those who may install apps,
// and BotApp Center offers them no Pin or Unpin, since the pins are the home's, which its owners and admins change.
// What the home's owner does reaches the member's open page without a reload: their pin, and an app they publish.
// The Test Preview's one person is the member here, of Kim's home, which the test makes with two published apps, Notes
// and Trips (its starter apps and sample Calendar marked as had, so it has only those). Kim acts from a server of her
// own on the same database: the apps feature started in the test's process, as another server of the copy (D-15), whose
// news reaches the member's page through PostgreSQL. The test deletes the home, Kim and what they made.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/member-apps.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const SCREENS = { home: "main", screens: { main: { content: [{ type: "text", value: "Hello from the app" }] } } };
const WIDTHS = [{ name: "a phone", width: 390, height: 844 }, { name: "a computer", width: 1280, height: 800 }] as const;

/** The apps section's rows, by name, in order. */
const appRows = (page: Page) => shell.section(page, "Apps").locator("button.mb-row .mb-row__name");

/**
 * Kim's home, with the Test Preview's person its member, and Kim's own server: `kim(method, path, body)` her requests
 * there, `publish(name)` an app of hers made and published, `pins(ids)` the home's pins set as she sets them.
 */
async function kimsHome() {
  const knex = connectTestDb();
  const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const person = String((await knex("workspaces").where({ slug: "you" }).first()).owner_user_id);
  const [kim] = await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `kim-${stamp}`, email: `kim-${stamp}@example.com`, username: `kim${stamp}`, display_name: "Kim"
  }).returning("id");
  const kimId = String(kim.id);
  const slug = `kims-apps-${stamp}`;
  const [home] = await knex("workspaces").insert({ slug, name: `Kim's apps ${stamp}`, owner_user_id: kimId, is_personal: false }).returning("id");
  const homeId = String(home.id);
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: kimId, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: person, role_sid: "member", status: "active" }
  ]);
  await knex("workspace_settings").insert({ workspace_id: homeId });
  // Its starter apps and sample Calendar had already (D-130, D-277): the home has only the apps the test makes.
  await knex("app_settings").insert({ workspace_id: homeId, starter_apps_at: new Date(), sample_calendar_at: new Date() });
  const server = await startApps({ knex });
  const workspace = { id: homeId, slug };
  const options = server.memberOptions(kimId, workspace, { role: "owner", permissions: ["workspace.settings.update"] });
  const kimAsks = server.browser({ member: { userId: kimId, workspace } });
  const actor = { type: "person", id: kimId, name: "Kim" };
  const made: Record<string, string> = {};
  async function publish(name: string) {
    const app = await server.apps.apps.createApp(actor, { name }, options);
    expect((await server.apps.apps.saveDraft(actor, app.slug, SCREENS, "First", options)).errors).toEqual([]);
    await server.apps.apps.publish(actor, app.slug, { canManage: true }, options);
    made[name] = String(app.id);
    return app;
  }
  async function pins(names: string[]) {
    const answer = await kimAsks("PUT", `/api/w/${slug}/apps/pins`, { appIds: names.map((name) => made[name]) });
    expect([answer.status, answer.body.pins]).toEqual([200, names.map((name) => made[name])]);
  }
  async function remove() {
    await server.stop();
    for (const table of ["home_app_pins", "app_versions", "audit_events", "apps", "app_settings", "conversations", "bots", "usage_events", "usage_daily", "usage_monthly", "workspace_settings", "workspace_memberships"]) {
      await knex(table).where({ workspace_id: homeId }).del();
    }
    await knex("workspaces").where({ id: homeId }).del();
    await knex("users").where({ id: kimId }).del();
    await knex.destroy();
  }
  await publish("Notes");
  await publish("Trips");
  return { path: `/w/${slug}`, publish, pins, remove };
}

/** The sidebar shown: on a phone, its drawer opened. */
async function sidebarShown(page: Page, width: number) {
  if (width < 600) await page.getByRole("button", { name: "Your chats" }).first().click();
  await expect(shell.section(page, "Apps")).toBeVisible();
}

for (const size of WIDTHS) {
  test(`on ${size.name}, a member sees the home's apps in the sidebar with no +, and opens one`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const home = await kimsHome();
    try {
      await home.pins(["Trips"]);
      await openShell(page, "", home.path);
      await sidebarShown(page, size.width);
      await expect(appRows(page)).toHaveText(["Trips", "Notes"]);
      await expect(shell.section(page, "Apps").getByRole("button", { name: "Get BotApps" })).toHaveCount(0);

      await shell.appRow(page, "Notes").click();
      const bar = page.getByRole("navigation", { name: "App switcher" });
      await expect(bar.getByTestId("switcher-notes")).toHaveAttribute("aria-current", "page");
      await expect(page.frameLocator('[data-testid="switcher-frame-notes"]').getByText("Hello from the app")).toBeVisible();

      // BotApp Center: the home's pins are its owners' and admins' to change, so a tile's menu has no Pin or Unpin.
      await page.goto(`${home.path}/apps`);
      await page.getByTestId("app-tile-trips").getByRole("button", { name: "App menu: Trips" }).click();
      const menu = page.locator(".v-overlay--active .v-list");
      await expect(menu.getByText("Change picture")).toBeVisible();
      await expect(menu.getByText(/Pin to sidebar|Unpin from sidebar/u)).toHaveCount(0);
    } finally {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      await home.remove();
    }
  });

  test(`on ${size.name}, the owner's pin and new app reach a member's open page without a reload`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    const home = await kimsHome();
    try {
      await openShell(page, "", home.path);
      await sidebarShown(page, size.width);
      await expect(appRows(page)).toHaveText(["Notes", "Trips"]);
      await page.evaluate(() => Object.assign(window, { stillThisPage: true }));

      await home.pins(["Trips"]);
      await expect(appRows(page)).toHaveText(["Trips", "Notes"]);
      await home.publish("Budget");
      await expect(appRows(page)).toHaveText(["Trips", "Budget", "Notes"]);
      expect(await page.evaluate(() => (window as unknown as { stillThisPage?: boolean }).stillThisPage)).toBe(true);
    } finally {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      await home.remove();
    }
  });
}
