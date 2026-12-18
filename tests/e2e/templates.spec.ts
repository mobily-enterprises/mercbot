import { HOME, answered, cleanupAfterEach, deleteBot, directChat, expect, homeApi, shell, test, type Page } from "./harness";

// The bot templates' Tested badge (D-43, D-79), where people choose a bot: the gallery, a template's page, and the
// preview before Add bot. A Test Preview's own results (tests/support/start-test-app.mjs) have Pantry, the weekly meal
// planner, passing its end-to-end check today, Fernhill failing it, and nothing else; people see only the badge, never
// the checks themselves (D-79). Run with:
// vibe64-helper playwright --target test-app test tests/e2e/templates.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

const TESTED = "weekly-meal-planner";
const UNTESTED = "plant-care";
type Summary = { slug: string; name: string; tested: string | null };

/** The badge the page should show for a day the check passed, in the browser's own way of writing dates. */
const testedOn = (page: Page, day: string) => page.evaluate((date) => `Tested ${new Date(`${date}T12:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`, day);

/** The gallery as the API gives it, with the one tested day there should be. */
async function gallery(page: Page) {
  const { templates } = (await (await page.request.get("/api/templates")).json()) as { templates: Summary[] };
  expect(templates.filter((entry) => entry.tested).map((entry) => entry.slug), "only Pantry passed its check here").toEqual([TESTED]);
  const day = templates.find((entry) => entry.slug === TESTED)!.tested!;
  expect(day).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
  return { templates, tested: await testedOn(page, day) };
}

test("the gallery shows the tested template's badge and no other, on a computer and on a phone", async ({ page }) => {
  await page.goto("/templates");
  const { templates, tested } = await gallery(page);
  // The Mercbot team's chip lists every template, in the API's order.
  await page.getByRole("button", { name: "Mercbot team" }).click();
  // Each template's row (the link to its page) shows its name, and only the tested one a badge.
  const rows = page.locator("[data-template-entry]");
  await expect(rows).toHaveCount(templates.length);
  for (const [index, entry] of templates.entries()) await expect(rows.nth(index).getByText(entry.name, { exact: true })).toBeVisible();
  await expect(rows.locator("[data-tested-badge]")).toHaveText([tested]);
  // Its title says what the badge means (templatesApi.js testedMeaning).
  await expect(rows.filter({ hasText: "Pantry" }).locator("[data-tested-badge]")).toHaveAttribute("title", "The Mercbot team checked this bot end to end: it gets to work on what you ask, asks only what it needs, and makes no routine and sends nothing without a yes.");

  // On a phone the badge wraps under the name instead of widening the page.
  await page.setViewportSize({ width: 390, height: 844 });
  const badge = rows.filter({ hasText: "Pantry" }).locator("[data-tested-badge]");
  await badge.scrollIntoViewIfNeeded();
  await expect(badge).toBeInViewport({ ratio: 1 });
  const width = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
  expect(width[0]).toBeLessThanOrEqual(width[1]);
});

test("a template's page shows its badge once its check passed", async ({ page }) => {
  // People see the badge only: no check, no reasons, and an untested template shows none.
  await page.goto(`/templates/${UNTESTED}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Fernhill");
  await expect(page.locator("[data-tested-badge]")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText("The judge");

  await page.goto(`/templates/${TESTED}`);
  const { tested } = await gallery(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pantry");
  await expect(page.locator("[data-tested-badge]")).toHaveText(tested);
});

/**
 * Mercbot opened from a template's link: Add bots, on the template's preview. The person's welcome chat is made first,
 * as their first visit makes it (POST /chats/welcome, made once), so the home has a chat and its page opens on the shell,
 * never on the intro slides, whichever spec opened the home before.
 */
async function openPreview(page: Page, slug: string) {
  await (await homeApi(page)).post("/chats/welcome");
  await page.goto(`${HOME}?template=${slug}`);
  const preview = page.getByRole("dialog", { name: "Add bots" });
  await expect(preview.getByRole("button", { name: "Next" })).toBeEnabled();
  await expect(page.getByText("Slide 1 of 3: Meet your bot")).toHaveCount(0);
  return preview;
}

// 20 November (D-98, amended): a template's link opens Add bots with it chosen, where Add bot's preview was; Next names
// the bot, with the template's own name and look to start with, and Create makes it.
test("the preview in Add bots shows the badge, and adding still works", async ({ page }) => {
  await page.goto("/templates");
  const { tested } = await gallery(page);
  const untested = await openPreview(page, UNTESTED);
  // An untested template shows no badge: "Not tested yet" told a person nothing they could act on (UX pass, D-240,
  // D-79); a tested one keeps its badge, below. The templates to choose from wait, hidden, behind its preview.
  await expect(untested.locator("[data-tested-badge]:visible")).toHaveCount(0);
  await untested.getByRole("button", { name: "Close" }).click();
  await expect(untested).toBeHidden();

  const preview = await openPreview(page, TESTED);
  await expect(preview.getByRole("heading", { name: /^Pantry/u })).toBeVisible();
  await expect(preview.locator("[data-tested-badge]:visible")).toHaveText(tested);
  await preview.getByRole("button", { name: "Next" }).click();
  await expect(preview.getByRole("textbox", { name: "Bot name" })).toHaveValue("Pantry");
  const added = answered(page, "POST", `/api${HOME}/bots`);
  await preview.getByRole("button", { name: "Create" }).click();
  const { bot } = (await (await added).json()) as { bot: { id: string } };
  cleanup.after(() => deleteBot(page, String(bot.id)));
  await expect(preview).toBeHidden();
  // The new bot's direct chat opens (D-112), where its greeting already is.
  const chat = await directChat(page, String(bot.id));
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${chat.id}\\b`, "u"));
  // Its template's greeting (bot-templates/weekly-meal-planner.json), after "Hi <the person's first name>,".
  await expect(shell.chat(page)).toContainText("I'm Pantry. I plan the week's dinners and write the shopping list, grouped by aisle. Tell me what you need, for example \"plan dinners for this week\", \"what can I make with chicken and rice?\" or \"we're vegetarian on Mondays\".");
});
