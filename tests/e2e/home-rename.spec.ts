import { newHome, newStamp } from "../support/homes.mjs";
import { connectTestDb, expect, keepShot, openShell, othersHome, removeHome, settingsFromPalette, shell, test, type Page } from "./harness";

// Renaming a home (D-103) as a person does it, on the Test Preview target: in a home of their own, its owner opens
// Settings → General, where Home name refuses a name of spaces, and saving a new one shows it at once in the sidebar and
// the home switcher, without reading the page again; as a member of someone else's home, they see its name and that its
// owners and admins change it, with nothing to type in. Screenshots light and dark. Each test's home (its chats go with
// it), and the person it makes, are deleted after it, a timed-out one too.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/home-rename.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
// The two tests share nothing (each has its own home), so they spread over the workers.
test.describe.configure({ mode: "parallel" });

async function openGeneral(page: Page) {
  await settingsFromPalette(page, "General");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  return settings;
}

let knex: ReturnType<typeof connectTestDb>;
/** What a test made, removed after it. */
let removals: Array<() => Promise<void>> = [];
test.beforeEach(async () => {
  knex = connectTestDb();
  removals = [];
});
test.afterEach(async () => {
  for (const remove of removals) await remove();
  await knex.destroy();
});

test("a home's owner renames it in Settings → General, and the sidebar and the switcher show it at once", async ({ page }, testInfo) => {
  const stamp = newStamp();
  const renamed = `The Smiths ${stamp}`;
  // A home of the Test Preview's person, who owns it.
  const person = (await knex("workspaces").where({ slug: "you" }).first()).owner_user_id;
  const { homeId, slug } = await newHome({ knex }, person, { name: `Rename ${stamp}`, slug: "rename", settings: true, stamp });
  removals.push(() => removeHome(knex, homeId, { page }));

  // Screenshots with transitions finished, so the Settings dialog isn't caught fading in.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openShell(page, "", `/w/${slug}`);
  await expect(shell.sidebar(page).getByRole("button", { name: `Home: Rename ${stamp}. Switch home` })).toBeVisible();

  const settings = await openGeneral(page);
  const field = settings.getByRole("textbox", { name: "Home name" });
  await expect(field).toHaveValue(`Rename ${stamp}`);
  await field.scrollIntoViewIfNeeded();
  await expect(settings.getByRole("button", { name: "Save", exact: true }), "nothing to save until it changes").toHaveCount(0);

  // A name of spaces can't be saved.
  await field.fill("   ");
  await expect(settings.getByRole("alert").filter({ hasText: "A home needs a name." })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await keepShot(page, testInfo.outputPath("home-name-empty.png"));

  // A new name: saved on JSKIT's route for the home, and shown at once where the home's name is.
  await field.fill(renamed);
  const saved = page.waitForResponse((response) =>
    response.request().method() === "PATCH" && new URL(response.url()).pathname === `/api/w/${slug}`);
  await settings.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).ok()).toBe(true);
  await expect(settings.getByRole("button", { name: "Save", exact: true })).toHaveCount(0);
  await expect(field).toHaveValue(renamed);
  await expect(shell.sidebar(page).getByRole("button", { name: `Home: ${renamed}. Switch home` })).toBeAttached();
  expect((await knex("workspaces").where({ id: homeId }).first()).name).toBe(renamed);
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await keepShot(page, testInfo.outputPath(`home-name-owner-${scheme}.png`));
  }
  await page.emulateMedia({ colorScheme: "light" });

  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await shell.sidebar(page).getByRole("button", { name: `Home: ${renamed}. Switch home` }).click();
  // The switcher's menu of homes (docs/ui-style.md, "Menus"): this one by its new name, checked, the home open.
  const listed = page.getByRole("menuitemradio").filter({ hasText: renamed });
  await expect(listed).toBeVisible();
  await expect(listed).toHaveAttribute("aria-checked", "true");
  await keepShot(page, testInfo.outputPath("home-switcher-renamed.png"));
});

test("a member of someone else's home sees its name in Settings → General and who changes it, with nothing to type in", async ({ page }, testInfo) => {
  const kims = await othersHome(knex, { name: "Kim's team", slug: "kims" });
  removals.push(() => kims.remove(page));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openShell(page, "", kims.path);
  const asMember = await openGeneral(page);
  await expect(asMember.getByRole("textbox", { name: "Home name" })).toHaveCount(0);
  await expect(asMember.getByText("The home's owners and admins can change it.")).toBeVisible();
  await asMember.getByText("The home's owners and admins can change it.").scrollIntoViewIfNeeded();
  await expect(asMember.getByText(kims.name, { exact: true })).toBeVisible();
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await keepShot(page, testInfo.outputPath(`home-name-member-${scheme}.png`));
  }
});
