import { cleanupAfterEach, connectTestDb, expect, focusRing, homeWithBen, openShell, othersHome, pastIntro, settingsFromPalette, test, type Page } from "./harness";

// Settings lists Mercbot's own sections: every one to the home's owners and admins, and to a member only those they use;
// the API guard fails the test on any of the page's calls that the server refuses or leaves unanswered.
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

/** Opens the person's home (past the intro, for a new account) and Settings from the search palette. */
async function openSettings(page: Page) {
  await pastIntro(page);
  await settingsFromPalette(page, "General");
  const sections = page.getByRole("navigation", { name: "Settings sections" });
  await expect(sections.getByRole("button", { name: "General" })).toBeVisible();
  return sections;
}

// Settings' on/off switches (MercbotSwitch) show where the keyboard is with the ring Mercbot's other controls draw.
test("Settings' switches show keyboard focus with a ring that stands out at least 3:1, light and dark", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/w\/[^/?]+/u);
  await openSettings(page);
  const spellcheck = page.getByRole("dialog", { name: "Settings" }).getByRole("switch", { name: "Spell check while typing" });
  await spellcheck.focus();
  expect(await spellcheck.evaluate((element) => element.matches(":focus-visible")), "focused from the keyboard").toBe(true);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${colorScheme}\\b`, "u"));
    const ring = await focusRing(spellcheck);
    expect(ring.style, colorScheme).toBe("solid");
    expect(ring.width, colorScheme).toBeGreaterThanOrEqual(2);
    expect(ring.ratio, `${colorScheme}: the ring against what's behind it`).toBeGreaterThanOrEqual(3);
  }
});

test("a home's owner gets Mercbot's own Settings sections, and General has no Sign out", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/w\/[^/?]+/u);
  const sections = await openSettings(page);
  // The home's main bot and Builder and its bots' common knowledge are the home's, not a bot's, so they have sections
  // of their own after Templates (D-119), and so does every recurring task in the home (D-132).
  await expect(sections.getByRole("button")).toHaveText([
    "General",
    "Computer",
    "Permissions",
    "File storage",
    "Website",
    "Templates",
    "Main bot and Builder",
    "Bots' common knowledge",
    "Recurring tasks",
    "Vault",
    "Spending",
    "Mercbot account",
    "About"
  ]);
  // Nobody signs in to or out of a person's own copy (D-81): General has no Sign out, and leads to Your account.
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("button", { name: "Your account" })).toBeVisible();
  await expect(settings.getByRole("button", { name: "Sign out" })).toHaveCount(0);

  // Main bot and Builder: both rows, which the home's owner may change (no line saying only owners and admins can).
  await sections.getByRole("button", { name: "Main bot and Builder" }).click();
  await expect(settings.getByRole("heading", { name: "Main bot and Builder" })).toBeVisible();
  const choices = settings.getByRole("region", { name: "Main bot and Builder" });
  await expect(choices.getByText(/^(Main bot|Builder)$/u)).toHaveText(["Main bot", "Builder"]);
  // Each row's choice, which only someone who may change it gets (a plain value otherwise).
  await expect(choices.getByRole("button", { name: "Main bot", exact: true })).toBeVisible();
  await expect(choices.getByRole("button", { name: "Builder", exact: true })).toBeVisible();
  await expect(choices.getByText("It can't be archived.", { exact: true })).toBeVisible();
  await expect(choices.getByText("It makes and changes the home's apps.", { exact: true })).toBeVisible();
  await expect(choices).not.toContainText("Only the home's owners and admins can change these.");
});

test("a member of someone else's home gets only the Settings sections they use, and an address to a hidden one opens All settings", async ({ page }) => {
  const knex = connectTestDb();
  const kims = await othersHome(knex, { name: "Kim's sections", slug: "kims-sections" });
  cleanup.after(async () => {
    await kims.remove(page);
    await knex.destroy();
  });
  // A section a member can't change and has nothing of their own in isn't listed for them (normal-mode cleanup).
  await openShell(page, "?settings=main-bot", kims.path);
  const settings = page.getByRole("dialog", { name: "Settings" });
  const sections = settings.getByRole("navigation", { name: "Settings sections" });
  await expect(sections.getByRole("button")).toHaveText([
    "General",
    "Computer",
    "Permissions",
    "Templates",
    "Bots' common knowledge",
    "Recurring tasks",
    "Vault",
    "Spending",
    "Mercbot account",
    "About"
  ]);
  // The address named a section hidden from them, so Settings opens at All settings, as for a section it doesn't have.
  await expect(settings.getByRole("heading", { name: "All settings", level: 2 })).toBeVisible();
  await expect(settings.getByText("Choose a section to see and change its settings.", { exact: true })).toBeVisible();
  await expect(sections.locator("[aria-current]")).toHaveCount(0);
});

test("Bots' common knowledge in a home with none says what it is and that there's none yet, never an error", async ({ page }) => {
  // A home of the test's own, so no other spec's entries can be in it.
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  cleanup.after(async () => {
    await home.remove();
    await knex.destroy();
  });
  await openShell(page, "?settings=common-knowledge", home.path);
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Bots' common knowledge" })).toBeVisible();
  const knowledge = settings.getByRole("region", { name: "Bots' common knowledge" });
  await expect(knowledge.getByText("Every bot in this home reads it in every chat.", { exact: true })).toBeVisible();
  await expect(knowledge.getByText("No common knowledge yet. Ask a bot to tell every bot something, such as a date or an allergy; it asks you first.", { exact: true })).toBeVisible();
  await expect(knowledge.getByRole("list", { name: "Common knowledge" })).toHaveCount(0);
  await expect(knowledge.getByRole("alert")).toHaveCount(0);
});
