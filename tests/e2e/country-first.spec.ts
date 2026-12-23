import type { Knex } from "knex";
import type { Locator } from "@playwright/test";
import { SIZES, amazingDevice, standing } from "./amazing";
import { expectAxeContrast } from "./axe";
import { answered, connectTestDb, expect, HOME, othersHome, pastIntro, removeHome, shell, test, type Page } from "./harness";

// "Where are you?" walked in a real browser (plan item 24; items 3 and 4), on the Test Preview target.
// - A new person (no home yet: their homes are answered empty once, as for someone with none) makes their first home on
//   the start page, in Classic and then in Amazing!: right after their name Mercbot asks where they are, the country
//   pre-chosen from the browser's locale (the spec's own `locale`) and the country's currency shown beneath it, ready to
//   keep or change; Create home saves the country and the currency before the home is made, and the home opens with no
//   second question.
// - Someone who joined a home by invitation (they never saw the start page) and has no country meets the same question
//   on a page of its own before the home opens, with no way past it (no close, Escape does nothing, another home's
//   address asks again, Save with no country is refused in place) until they answer; then the home opens.
// - That page at the plan's four sizes, from the keyboard alone, with reduced motion (nothing moves), and axe's contrast
//   check on it and on the start page's step, in light and dark.
// The fixtures give every person a country (fixtures.mjs: AU); each test takes the copy's one person's away for itself
// and puts it back, with their currency, after. The homes the tests make are deleted.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/country-first.spec.ts

test.use({ apiGuard: true });

const ASK = "Where are you? I'll keep things local for you.";

/** The copy's one person: their id, and their country and currency as the test found them. */
async function thePerson(knex: Knex) {
  const me = String((await knex("workspaces").where({ slug: HOME.split("/").pop() }).first()).owner_user_id);
  const country = await knex("person_countries").where({ user_id: me }).first("country");
  const settings = await knex("user_settings").where({ user_id: me }).first("currency_code");
  return { me, country: country?.country ?? null, currency: settings?.currency_code ?? "USD" };
}

/** The person's name as the copy keeps it. */
const nameOf = async (knex: Knex, me: string) => String((await knex("users").where({ id: me }).first("display_name")).display_name);

/** Takes the person's country away, so they're someone who hasn't said; `restore` puts back what the test found. */
async function withoutCountry(knex: Knex) {
  const found = await thePerson(knex);
  await knex("person_countries").where({ user_id: found.me }).del();
  return {
    ...found,
    async restore() {
      await knex("person_countries").where({ user_id: found.me }).del();
      if (found.country) await knex("person_countries").insert({ user_id: found.me, country: found.country });
      await knex("user_settings").where({ user_id: found.me }).update({ currency_code: found.currency });
    }
  };
}

/** The person's country and preferred currency as the server keeps them. */
async function saved(knex: Knex, me: string) {
  const country = await knex("person_countries").where({ user_id: me }).first("country");
  const settings = await knex("user_settings").where({ user_id: me }).first("currency_code");
  return { country: country?.country ?? null, currency: settings?.currency_code ?? null };
}

/** A field of the step ("Country", "Your currency"): what it shows chosen is its value (the choice's name). */
const field = (scope: Locator, name: string) => scope.getByRole("combobox", { name, exact: true });

/** Chooses `choice` in the step's `name` field: typed, and its option in the list pressed. */
async function choose(page: Page, scope: Locator, name: string, choice: string) {
  const box = field(scope, name);
  await box.click();
  await box.fill(choice);
  await page.getByRole("option", { name: choice, exact: true }).click();
  await expect(box).toHaveValue(choice);
}

/** Mercbot's main address as someone in no home sees it: their homes read once as none. The start page. */
async function startWithNoHome(page: Page) {
  await page.route("**/api/workspaces", (route) => (route.request().method() === "GET"
    ? route.fulfill({ status: 200, contentType: "application/vnd.api+json", body: JSON.stringify({ data: [] }) })
    : route.fallback()), { times: 1 });
  await page.goto("/");
  const screen = page.getByRole("main");
  await expect(screen.getByRole("heading", { name: "Hi! I'm Mercbot. What should I call you?" })).toBeVisible();
  return screen;
}

/** The start page's questions after the country, to Create home: the mode when asked (`mode`), the home's name, its address. */
async function onToCreate(page: Page, screen: Locator, homeName: string, mode: "Classic" | "" = "") {
  const next = screen.getByRole("button", { name: "Next", exact: true });
  await next.click();
  const askedName = screen.getByRole("heading", { name: "What shall we call your home?" });
  if (mode) {
    await expect(screen.getByRole("heading", { name: /How do you want to use me\?$/u })).toBeVisible();
    await screen.getByRole("button", { name: new RegExp(`^${mode}`, "u") }).click();
  }
  await expect(askedName).toBeVisible();
  const name = screen.getByRole("textbox", { name: "Home name" });
  await expect(name).toBeFocused();
  await name.fill(homeName);
  await next.click();
  await expect(screen.getByRole("heading", { name: "And its web address?" })).toBeVisible();
  const made = answered(page, "POST", "/api/workspaces");
  await screen.getByRole("button", { name: "Create home", exact: true }).click();
  const answer = await made;
  expect(answer.ok(), await answer.text()).toBe(true);
  return String((await answer.json()).data.attributes.slug);
}

/** The scheme the page shows, light or dark, once its theme has followed it. */
async function inScheme(page: Page, colorScheme: "light" | "dark") {
  await page.emulateMedia({ colorScheme });
  await expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
}

test.describe("a new person in Classic, in Ireland", () => {
  test.use({ locale: "en-IE" });

  test("the start page asks where they are right after their name, Ireland and the euro chosen, and keeps both before the home is made", async ({ page }) => {
    const knex = connectTestDb();
    const person = await withoutCountry(knex);
    let slug = "";
    try {
      const screen = await startWithNoHome(page);
      const name = screen.getByRole("textbox", { name: "Your name" });
      await expect(name).toBeFocused();
      // The person's name, as the copy keeps it, is offered as it is (the fixtures' person is named, not after their email).
      await expect(name).toHaveValue(await nameOf(knex, person.me));
      await screen.getByRole("button", { name: "Next", exact: true }).click();
      // Right after the name, before the mode question: where they are, with the country's currency beneath it.
      await expect(screen.getByRole("heading", { name: ASK })).toBeVisible();
      await expect(field(screen, "Country"), "the country has the keyboard").toBeFocused();
      await expect(field(screen, "Country")).toHaveValue("Ireland");
      await expect(field(screen, "Your currency")).toHaveValue("Euro (EUR)");
      await expect(screen.getByText("You can change it any time in Your account.", { exact: true })).toBeVisible();
      await expect(screen.getByText("2 of 5", { exact: true })).toBeAttached();
      for (const colorScheme of ["light", "dark"] as const) {
        await inScheme(page, colorScheme);
        await expectAxeContrast(page, `the start page's "Where are you?", ${colorScheme}`, screen);
      }
      await page.emulateMedia({ colorScheme: "light" });

      // Nothing saved until Create home: then the country and the currency, before the home.
      const order: string[] = [];
      page.on("request", (request) => {
        const path = new URL(request.url()).pathname;
        if (request.method() === "PUT" && path === "/api/account/country") order.push("country");
        if (request.method() === "PATCH" && path === "/api/settings/preferences") order.push("currency");
        if (request.method() === "POST" && path === "/api/workspaces") order.push("home");
      });
      slug = await onToCreate(page, screen, `Classic ${Date.now().toString(36)}`, "Classic");
      expect(order).toEqual(["country", "currency", "home"]);
      expect(await saved(knex, person.me)).toEqual({ country: "IE", currency: "EUR" });
      // The home opens in Classic, with no second question.
      await expect(page).toHaveURL(new RegExp(`/w/${slug}(?:[?#]|$)`, "u"));
      await pastIntro(page);
      await expect(shell.sidebar(page)).toBeVisible();
      await expect(page.getByRole("heading", { name: ASK })).toHaveCount(0);
    } finally {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      if (slug) await removeHome(knex, String((await knex("workspaces").where({ slug }).first("id")).id));
      await person.restore();
      await knex.destroy();
    }
  });
});

test.describe("a new person in Amazing!, in New Zealand", () => {
  test.use({ locale: "en-NZ" });

  test("the start page asks where they are, New Zealand and its dollar chosen; the currency changed is the one kept", async ({ page }) => {
    const knex = connectTestDb();
    const person = await withoutCountry(knex);
    let slug = "";
    try {
      await amazingDevice(page);
      const screen = await startWithNoHome(page);
      const name = screen.getByRole("textbox", { name: "Your name" });
      await expect(name).toBeFocused();
      // The person's name, as the copy keeps it, is offered as it is (the fixtures' person is named, not after their email).
      await expect(name).toHaveValue(await nameOf(knex, person.me));
      await screen.getByRole("button", { name: "Next", exact: true }).click();
      await expect(screen.getByRole("heading", { name: ASK })).toBeVisible();
      await expect(field(screen, "Country")).toHaveValue("New Zealand");
      await expect(field(screen, "Your currency")).toHaveValue("New Zealand Dollar (NZD)");
      // The mode is this device's already: four questions, the country the second.
      await expect(screen.getByText("2 of 4", { exact: true })).toBeAttached();
      // The currency is theirs to change: the Australian dollar, and choosing another country keeps it.
      await choose(page, screen, "Your currency", "Australian Dollar (AUD)");
      await choose(page, screen, "Country", "Australia");
      await choose(page, screen, "Country", "New Zealand");
      await expect(field(screen, "Your currency")).toHaveValue("Australian Dollar (AUD)");
      slug = await onToCreate(page, screen, `Amazing ${Date.now().toString(36)}`);
      expect(await saved(knex, person.me)).toEqual({ country: "NZ", currency: "AUD" });
      // The home opens in Amazing!, on Mercbot's chat, with no second question.
      await expect(page).toHaveURL(new RegExp(`/w/${slug}(?:[?#]|$)`, "u"));
      await expect(page.locator("header.mb-amazing")).toBeVisible();
      await expect(shell.composer(page)).toHaveAccessibleName("Message Mercbot");
      await expect(page.getByRole("heading", { name: ASK })).toHaveCount(0);
    } finally {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      if (slug) await removeHome(knex, String((await knex("workspaces").where({ slug }).first("id")).id));
      await person.restore();
      await knex.destroy();
    }
  });
});

test.describe("someone who joined by invitation, in Canada", () => {
  test.use({ locale: "en-CA" });
  let knex: Knex;
  let person: Awaited<ReturnType<typeof withoutCountry>>;
  let kims: Awaited<ReturnType<typeof othersHome>>;

  test.beforeEach(async () => {
    knex = connectTestDb();
    kims = await othersHome(knex, { owner: "Kim Lee", name: "Maple Bakery", slug: "maple" });
    // Kim has been in her home: its Mercbot is there, before she invited anyone.
    await knex("bots").insert({ workspace_id: kims.homeId, made_by: kims.owner, name: "Mercbot", color: "#FF7A00", library_template: "general", is_main: true });
    person = await withoutCountry(knex);
  });
  test.afterEach(async ({ page }) => {
    await kims.remove(page);
    await person.restore();
    await knex.destroy();
  });

  const ask = (page: Page) => page.getByRole("main").filter({ has: page.getByRole("heading", { name: ASK }) });

  test("meets \"Where are you?\" before the home opens, can't get past it without answering, and the home opens once it's saved", async ({ page }) => {
    await page.goto(kims.path);
    const asked = ask(page);
    await expect(asked).toBeVisible();
    await expect(field(asked, "Country")).toHaveValue("Canada");
    await expect(field(asked, "Your currency")).toHaveValue("Canadian Dollar (CAD)");
    // No shell behind it, and no way past: no close, no Not now; Escape leaves it; another home asks again.
    await expect(page.locator(".mb-shell")).toHaveCount(0);
    await expect(shell.composer(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^(Close|Not now|Skip|Later|Cancel)$/u })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(asked).toBeVisible();
    await page.goto(HOME);
    await expect(ask(page)).toBeVisible();
    await expect(page.locator(".mb-shell")).toHaveCount(0);
    await page.goto(kims.path);
    // Saved with no country: refused in place, nothing sent.
    await field(ask(page), "Country").fill("");
    await ask(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(ask(page).getByText("Say which country you're in.", { exact: true })).toBeVisible();
    expect((await saved(knex, person.me)).country).toBeNull();
    await choose(page, ask(page), "Country", "Canada");
    const put = answered(page, "PUT", "/api/account/country");
    await ask(page).getByRole("button", { name: "Save", exact: true }).click();
    expect((await put).ok()).toBe(true);
    // The home opens, with Mercbot's welcome for an invited person, and nothing asks again on the next home.
    await pastIntro(page);
    await expect(ask(page)).toHaveCount(0);
    expect(await saved(knex, person.me)).toEqual({ country: "CA", currency: "CAD" });
    await page.goto(HOME);
    await pastIntro(page);
    await expect(page.getByRole("heading", { name: ASK })).toHaveCount(0);
  });

  test("from the keyboard alone: the country has the keyboard, Tab to the currency and to Save, Enter saves", async ({ page }) => {
    await page.goto(kims.path);
    const asked = ask(page);
    await expect(field(asked, "Country")).toBeFocused();
    // Another country typed over the one chosen, and taken with Enter.
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("Ireland");
    await expect(page.getByRole("option", { name: "Ireland", exact: true })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(field(asked, "Country")).toHaveValue("Ireland");
    await expect(field(asked, "Your currency")).toHaveValue("Euro (EUR)");
    // Tab to the currency, then to Save.
    await page.keyboard.press("Tab");
    await expect(field(asked, "Your currency")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(asked.getByRole("button", { name: "Save", exact: true })).toBeFocused();
    const put = answered(page, "PUT", "/api/account/country");
    await page.keyboard.press("Enter");
    expect((await put).ok()).toBe(true);
    await pastIntro(page);
    expect(await saved(knex, person.me)).toEqual({ country: "IE", currency: "EUR" });
  });

  for (const size of SIZES) {
    test(`at ${size.width} by ${size.height}: the question, both fields and Save in reach, and nothing wider than the window`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.goto(kims.path);
      const asked = ask(page);
      await expect(asked).toBeVisible();
      const wrong: Record<string, string> = {};
      for (const [name, target] of Object.entries({
        question: asked.getByRole("heading", { name: ASK }),
        country: field(asked, "Country"),
        currency: field(asked, "Your currency"),
        save: asked.getByRole("button", { name: "Save", exact: true })
      })) {
        await target.scrollIntoViewIfNeeded();
        const at = await standing(target);
        if (!at.inView || !at.onTop) wrong[name] = JSON.stringify(at);
      }
      expect(wrong, "each in view and on top, scrolled to").toEqual({});
      expect(await asked.evaluate((main) => main.scrollWidth <= main.clientWidth + 1), "no sideways scroll").toBe(true);
      const save = await standing(asked.getByRole("button", { name: "Save", exact: true }));
      expect(save.height, "Save at least 44 px tall").toBeGreaterThanOrEqual(44);
    });
  }

  test("with reduced motion, nothing on the page moves", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(kims.path);
    await expect(ask(page)).toBeVisible();
    await expect.poll(() => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running")
      .map((animation) => `${animation instanceof CSSAnimation ? animation.animationName : animation instanceof CSSTransition ? animation.transitionProperty : "animate"} on ${((animation.effect as KeyframeEffect | null)?.target as Element | null)?.getAttribute("class") || ""}`)), { message: "what moves" }).toEqual([]);
  });

  test("reads well in light and dark (axe's contrast check)", async ({ page }) => {
    await page.goto(kims.path);
    await expect(ask(page)).toBeVisible();
    for (const colorScheme of ["light", "dark"] as const) {
      await inScheme(page, colorScheme);
      await expectAxeContrast(page, `"Where are you?" before the home, ${colorScheme}`, ask(page));
    }
  });
});
