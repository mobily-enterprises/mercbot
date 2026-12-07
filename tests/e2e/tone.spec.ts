import { answered, connectTestDb, expect, homeApi, homeWithBen, lightAndDarkShots, openShell, shell, test, type Page } from "./harness";

// A home's tone, as people use it, on the Test Preview target: in a home of their own, its owner chooses the home's
// level in Settings → General (Tone, a radio group of five, Neutral the default) with the keyboard and the pointer, and
// gives a bot a level of its own on its card ("Same as the home (<level>)" or one of the five); reading the page again
// shows both. As a member of someone else's home they read both, with nothing to change and that only owners change
// them. At 1280 and 390 px wide, light and dark screenshots at each screen. The test deletes the homes and people it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/tone.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const NOTE = "Chats inside apps stay calm: never more playful than Neutral.";
const WIDTHS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }] as const;

/**
 * The home's Settings at General (as a link to a section opens it: the palette loses what's typed to the welcome
 * chat's message box, which takes the keyboard as its name card shows), scrolled to its Tone.
 */
async function openGeneral(page: Page, path: string) {
  await openShell(page, "?settings=general", path);
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings).toBeVisible();
  const tone = settings.getByRole("region", { name: "Tone", exact: true });
  await tone.scrollIntoViewIfNeeded();
  await expect(tone.getByText(NOTE, { exact: false })).toBeVisible();
  return tone;
}

const card = (page: Page) => shell.details(page, "Chef's card");

/** Chef's card at its Details tab, scrolled to its Tone. */
async function chefsTone(page: Page, path: string, chef: string) {
  await openShell(page, `?member=bot:${chef}`, path);
  await card(page).getByRole("tab", { name: "Details" }).click();
  const tone = card(page).getByRole("region", { name: "Tone", exact: true });
  await tone.scrollIntoViewIfNeeded();
  await expect(tone.getByText(NOTE, { exact: false })).toBeVisible();
  return tone;
}

test("an owner chooses the home's tone and a bot's own, and reading the page again shows both", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  try {
    await page.setViewportSize(WIDTHS[0]);
    await page.emulateMedia({ reducedMotion: "reduce" });

    // Neutral, the default, until an owner picks another: the five as one radio group named by its title.
    let tone = await openGeneral(page, home.path);
    const levels = tone.getByRole("radiogroup", { name: "Tone" });
    await expect(levels.getByRole("radio")).toHaveCount(5);
    await expect(levels.getByRole("radio", { name: /^Neutral · Default/u })).toBeChecked();

    // By keyboard: the arrow moves to the next level, which is kept at once.
    let saved = answered(page, "PATCH", `/api${home.path}/home-tone`);
    await levels.getByRole("radio", { name: /^Neutral/u }).focus();
    await page.keyboard.press("ArrowDown");
    expect((await saved).request().postDataJSON()).toEqual({ tone: "playful" });
    await expect(levels.getByRole("radio", { name: /^Slightly playful/u })).toBeChecked();
    await expect(levels.getByRole("radio", { name: /^Slightly playful/u })).toBeFocused();
    await expect(page.getByText("Your bots' tone is now Slightly playful")).toBeVisible();

    // By pointer: another level's words choose it.
    saved = answered(page, "PATCH", `/api${home.path}/home-tone`);
    await levels.getByText("Serious but balanced", { exact: true }).click();
    expect((await saved).request().postDataJSON()).toEqual({ tone: "balanced" });
    await expect(levels.getByRole("radio", { name: /^Serious but balanced/u })).toBeChecked();
    await lightAndDarkShots(page, testInfo, "tone-home-owner");
    await page.keyboard.press("Escape");

    // Chef follows the home, named with its level; an owner gives it its own.
    let chefTone = await chefsTone(page, home.path, home.chef);
    const choice = chefTone.getByRole("button", { name: "Chef's tone" });
    await expect(choice).toHaveAccessibleDescription("Same as the home (Serious but balanced)");
    await choice.click();
    const options = page.getByRole("listbox", { name: "Chef's tone" });
    await expect(options.getByRole("option")).toHaveText([
      "Same as the home (Serious but balanced)", "Serious", "Serious but balanced", "Neutral", "Slightly playful", "Very playful"
    ]);
    saved = answered(page, "PATCH", `/api${home.path}/bots/${home.chef}`);
    await options.getByRole("option", { name: "Very playful" }).click();
    expect((await saved).request().postDataJSON()).toEqual({ tone: "very_playful" });
    await expect(choice).toHaveAccessibleDescription("Very playful");
    await expect(chefTone.getByText("Silly, but not in every reply.")).toBeVisible();
    await lightAndDarkShots(page, testInfo, "tone-bot-owner");

    // Kept: the page read again shows both, and the bots' list has Chef's own.
    tone = await openGeneral(page, home.path);
    await expect(tone.getByRole("radio", { name: /^Serious but balanced/u })).toBeChecked();
    await page.keyboard.press("Escape");
    chefTone = await chefsTone(page, home.path, home.chef);
    await expect(chefTone.getByRole("button", { name: "Chef's tone" })).toHaveAccessibleDescription("Very playful");
    const { bots } = await (await homeApi(page, home.path)).get("/bots");
    const chef = bots.find((bot: { id: string }) => String(bot.id) === home.chef);
    expect([chef.tone, chef.toneEffective]).toEqual(["very_playful", "very_playful"]);

    // Back on the home's tone, by keyboard on the card's list.
    const back = chefTone.getByRole("button", { name: "Chef's tone" });
    await back.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox", { name: "Chef's tone" })).toBeFocused();
    await page.keyboard.press("Home");
    saved = answered(page, "PATCH", `/api${home.path}/bots/${home.chef}`);
    await page.keyboard.press("Enter");
    expect((await saved).request().postDataJSON()).toEqual({ tone: "home" });
    await expect(back).toHaveAccessibleDescription("Same as the home (Serious but balanced)");
    await expect(back).toBeFocused();

    // At a phone's width: Settings' Tone and the card's, light and dark.
    await page.setViewportSize(WIDTHS[1]);
    tone = await openGeneral(page, home.path);
    await expect(tone.getByRole("radio", { name: /^Serious but balanced/u })).toBeChecked();
    await lightAndDarkShots(page, testInfo, "tone-home-owner-phone");
    await page.keyboard.press("Escape");
    chefTone = await chefsTone(page, home.path, home.chef);
    await expect(chefTone.getByRole("button", { name: "Chef's tone" })).toBeVisible();
    await lightAndDarkShots(page, testInfo, "tone-bot-owner-phone");
  } finally {
    await home.remove();
    await knex.destroy();
  }
});

test("a member reads the home's tone and a bot's, with nothing to change, at both widths", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const stamp = Date.now().toString(36);
  let homeId = "";
  let kimId = "";
  try {
    const person = String((await knex("workspaces").where({ slug: "you" }).first()).owner_user_id);
    const [kim] = await knex("users").insert({
      auth_provider: "test", auth_provider_user_sid: `kim-${stamp}`, email: `kim-${stamp}@example.com`, username: `kim${stamp}`, display_name: "Kim"
    }).returning("id");
    kimId = String(kim.id);
    const slug = `kims-tone-${stamp}`;
    const [made] = await knex("workspaces").insert({ slug, name: `Kim's team ${stamp}`, owner_user_id: kimId, is_personal: false }).returning("id");
    homeId = String(made.id);
    await knex("workspace_memberships").insert([
      { workspace_id: homeId, user_id: kimId, role_sid: "owner", status: "active" },
      { workspace_id: homeId, user_id: person, role_sid: "member", status: "active" }
    ]);
    await knex("workspace_settings").insert({ workspace_id: homeId });
    const chef = String((await knex("bots").insert({ made_by: kimId, workspace_id: homeId, name: "Chef", color: "#E65100", library_template: "general" }).returning("id"))[0].id);
    const path = `/w/${slug}`;
    await page.emulateMedia({ reducedMotion: "reduce" });

    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      const suffix = size.width < 600 ? "-phone" : "";
      const tone = await openGeneral(page, path);
      await expect(tone.getByRole("radiogroup")).toHaveCount(0);
      await expect(tone.getByRole("radio")).toHaveCount(0);
      await expect(tone.locator("[data-home-tone]")).toHaveText(/^\s*Neutral · Default\s*Neither serious nor silly, fine with both\.\s*$/u);
      await expect(tone.getByText("Only the home's owners change it.")).toBeVisible();
      await lightAndDarkShots(page, testInfo, `tone-home-member${suffix}`);
      await page.keyboard.press("Escape");

      const chefTone = await chefsTone(page, path, chef);
      await expect(chefTone.getByRole("button", { name: "Chef's tone" })).toHaveCount(0);
      await expect(chefTone.locator("[data-bot-tone]")).toHaveText("Same as the home (Neutral)");
      await expect(chefTone.getByText("Only the home's owners change it.", { exact: false })).toBeVisible();
      await lightAndDarkShots(page, testInfo, `tone-bot-member${suffix}`);
    }
  } finally {
    if (page.url() !== "about:blank") await page.goto("about:blank");
    if (homeId) {
      await knex("conversations").where({ workspace_id: homeId }).del();
      await knex("bots").where({ workspace_id: homeId }).del();
      for (const table of ["usage_events", "usage_daily", "usage_monthly", "workspace_settings", "workspace_memberships"]) {
        await knex(table).where({ workspace_id: homeId }).del();
      }
      await knex("workspaces").where({ id: homeId }).del();
    }
    if (kimId) await knex("users").where({ id: kimId }).del();
    await knex.destroy();
  }
});
