import { answered, cleanupAfterEach, connectTestDb, expect, homeApi, homeWithBen, lightAndDarkShots, openShell, othersHome, shell, test, type Page } from "./harness";

// A home's tone, as people use it, on the Test Preview target: in a home of their own, its owner chooses the home's
// level in Settings → General (Tone, a radio group of five, Neutral the default) with the keyboard and the pointer, and
// gives a bot a level of its own on its card ("Same as the home (<level>)" or one of the five); reading the page again
// shows both. As a member of someone else's home they read both, with nothing to change and that only owners change
// them. At 1280 and 390 px wide (Settings opened once and resized in place), light and dark screenshots at each
// screen. The test deletes the homes and people it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/tone.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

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

/** Chef's card at its Details tab, scrolled to its Tone. */
async function chefsTone(page: Page, path: string, chef: string) {
  await openShell(page, `?member=bot:${chef}`, path);
  await shell.botCard(page, "Chef").getByRole("tab", { name: "Details" }).click();
  const tone = shell.botCard(page, "Chef").getByRole("region", { name: "Tone", exact: true });
  await tone.scrollIntoViewIfNeeded();
  await expect(tone.getByText(NOTE, { exact: false })).toBeVisible();
  return tone;
}

// The home's tone and a bot's own are two tests, each with its own home (test pass, 2026-12-12: the two in one test took
// 21 to 31 s beside other specs, past JSKIT's 30 s in a run of 49 specs on eight workers).
/** A home of the test's own (homeWithBen, with its bot Chef), removed after the test; the page at a computer's width. */
async function ownersHome(page: Page) {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  cleanup.after(async () => {
    await home.remove();
    await knex.destroy();
  });
  await page.setViewportSize(WIDTHS[0]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  return home;
}

test("an owner chooses the home's tone in Settings by keyboard and pointer, and reading the page again shows it, on a phone too", async ({ page }, testInfo) => {
  const home = await ownersHome(page);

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

  // Kept: the page read again shows it. Settings' Tone at a phone's width too, light and dark (Settings resized in place).
  tone = await openGeneral(page, home.path);
  await expect(tone.getByRole("radio", { name: /^Serious but balanced/u })).toBeChecked();
  await page.setViewportSize(WIDTHS[1]);
  await tone.scrollIntoViewIfNeeded();
  await expect(tone.getByRole("radio", { name: /^Serious but balanced/u })).toBeChecked();
  await lightAndDarkShots(page, testInfo, "tone-home-owner-phone");
});

test("an owner gives a bot a tone of its own on its card, reading the page again shows it, and the keyboard takes it back to the home's", async ({ page }, testInfo) => {
  const home = await ownersHome(page);
  // The home's tone, as an owner chooses it in Settings (the test above).
  await (await homeApi(page, home.path)).patch("/home-tone", { tone: "balanced" });

  // Chef follows the home, named with its level; an owner gives it its own.
  let chefTone = await chefsTone(page, home.path, home.chef);
  const choice = chefTone.getByRole("button", { name: "Chef's tone" });
  await expect(choice).toHaveAccessibleDescription("Same as the home (Serious but balanced)");
  await choice.click();
  const options = page.getByRole("listbox", { name: "Chef's tone" });
  await expect(options.getByRole("option")).toHaveText([
    "Same as the home (Serious but balanced)", "Serious", "Serious but balanced", "Neutral", "Slightly playful", "Very playful"
  ]);
  let saved = answered(page, "PATCH", `/api${home.path}/bots/${home.chef}`);
  await options.getByRole("option", { name: "Very playful" }).click();
  expect((await saved).request().postDataJSON()).toEqual({ tone: "very_playful" });
  await expect(choice).toHaveAccessibleDescription("Very playful");
  await expect(chefTone.getByText("Silly, but not in every reply.")).toBeVisible();
  await lightAndDarkShots(page, testInfo, "tone-bot-owner");

  // Kept: the page read again shows it, and the bots' list has Chef's own.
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

  // At a phone's width, light and dark: the card's Tone, the card opened there as a person opens it (opened on a
  // computer and the window narrowed, it isn't found as Chef's card: test pass, 2026-12-12).
  await page.setViewportSize(WIDTHS[1]);
  chefTone = await chefsTone(page, home.path, home.chef);
  await expect(chefTone.getByRole("button", { name: "Chef's tone" })).toBeVisible();
  await lightAndDarkShots(page, testInfo, "tone-bot-owner-phone");
});

test("a member reads the home's tone and a bot's, with nothing to change, at both widths", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Awaited<ReturnType<typeof othersHome>> | null = null;
  cleanup.after(async () => {
    await home?.remove(page);
    await knex.destroy();
  });
  // Kim's home, the Test Preview's person a member, with Kim's bot Chef.
  home = await othersHome(knex, { name: "Kim's team", slug: "kims-tone" });
  const chef = String((await knex("bots").insert({ made_by: home.owner, workspace_id: home.homeId, name: "Chef", color: "#E65100", library_template: "general" }).returning("id"))[0].id);
  const { path } = home;
  await page.emulateMedia({ reducedMotion: "reduce" });

  // Settings opened once, then read at each width, resized in place.
  await page.setViewportSize(WIDTHS[0]);
  const tone = await openGeneral(page, path);
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await tone.scrollIntoViewIfNeeded();
    await expect(tone.getByRole("radiogroup")).toHaveCount(0);
    await expect(tone.getByRole("radio")).toHaveCount(0);
    await expect(tone.locator("[data-home-tone]")).toHaveText(/^\s*Neutral · Default\s*Neither serious nor silly, fine with both\.\s*$/u);
    await expect(tone.getByText("Only the home's owners change it.")).toBeVisible();
    await lightAndDarkShots(page, testInfo, `tone-home-member${size.width < 600 ? "-phone" : ""}`);
  }
  await page.keyboard.press("Escape");

  // Chef's card, opened at each width as a person opens it there (opened on a computer and the window narrowed, it
  // isn't found as Chef's card: test pass, 2026-12-12).
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    const chefTone = await chefsTone(page, path, chef);
    await expect(chefTone.getByRole("button", { name: "Chef's tone" })).toHaveCount(0);
    await expect(chefTone.locator("[data-bot-tone]")).toHaveText("Same as the home (Neutral)");
    await expect(chefTone.getByText("Only the home's owners change it.", { exact: false })).toBeVisible();
    await lightAndDarkShots(page, testInfo, `tone-bot-member${size.width < 600 ? "-phone" : ""}`);
  }
});
