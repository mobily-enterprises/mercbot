import type { Locator } from "@playwright/test";
import { answered, cleanupAfterEach, connectTestDb, expect, openShell, pastIntro, removeHome, shell, shots, test, type Page } from "./harness";

// New home (D-36, D-109, D-112) as a person meets it, on the Test Preview target. Create a home opens New home, which
// asks only the home's name and address: no choice of who it's for or of how bots are shared, no teams, no cards,
// nothing that says "A team" (a team is only ever a set of bots, D-105). The address follows the name, said to be for
// good (D-295). Create home makes it and goes there, opening on the person's welcome chat with Mercbot, the home's
// everyone chat (D-294), named after the home, the first row under Rooms (what a new home starts with is
// welcomeChat.integration.test.js's). Screenshots light, dark and phone. The test deletes the home it makes. And someone
// in no home makes their first one on Mercbot's first screen, one question at a time.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/new-home.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

const newHomeDialog = (page: Page) => page.getByRole("dialog", { name: "New home" });

/** Create a home, from the home menu: New home. */
async function openNewHome(page: Page) {
  await openShell(page);
  await shell.sidebar(page).getByRole("button", { name: /^Home: .+\. Switch home$/u }).click();
  await page.getByRole("menuitem", { name: "Create a home" }).click();
  const dialog = newHomeDialog(page);
  await expect(dialog.getByRole("heading", { name: "New home" })).toBeVisible();
  return dialog;
}

/** Deletes the home called by `slug`, if it was made, with everything in it (harness.ts removeHome); the page leaves first. */
async function removeMadeHome(knex: ReturnType<typeof connectTestDb>, slug: string, page: Page) {
  const home = slug ? await knex("workspaces").where({ slug }).first() : null;
  if (home) await removeHome(knex, String(home.id), { page });
}

test("New home asks only the name and the address, and the new home opens on the person's welcome chat with Mercbot", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const homeName = `Plain ${Date.now().toString(36)}`;
  let slug = "";
  cleanup.after(async () => {
    await removeMadeHome(knex, slug, page);
    await knex.destroy();
  });
  const dialog = await openNewHome(page);
  await expect(dialog.getByText("Your home starts with Mercbot, which helps you add the bots you need.", { exact: true })).toBeVisible();
  const name = dialog.getByRole("textbox", { name: "Name your home" });
  await expect(name, "the name has the keyboard").toBeFocused();
  // Nothing but the name and the address: no choice of who it's for or how bots are shared, no teams, no cards, no
  // Something else.
  await expect(dialog.getByRole("radio")).toHaveCount(0);
  await expect(dialog).not.toContainText(/Who's it for|Just me|Shared|Private|Mixed/u);
  // Its only buttons: Close, Cancel and Create home, with no team or set to choose among them.
  await expect(dialog.getByRole("button")).toHaveCount(3);
  for (const button of ["Close", "Cancel", "Create home"]) await expect(dialog.getByRole("button", { name: button, exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: /^(?:Busy household|Something else)/u })).toHaveCount(0);
  await expect(dialog).not.toContainText(/\bA team\b/u);
  const create = dialog.getByRole("button", { name: "Create home", exact: true });
  await expect(create).toBeDisabled();
  await name.fill(homeName);
  await expect(create).toBeEnabled();
  // The address follows the name, as JSKIT keeps it, said in bold to be for good (D-295).
  const wanted = homeName.toLowerCase().replace(" ", "-");
  await expect(dialog.getByRole("textbox", { name: "Web address" })).toHaveValue(wanted);
  await expect(dialog.locator(".mb-home-address__where")).toHaveText(`${new URL(page.url()).host}/w/${wanted}`);
  const forGood = dialog.getByText("This web address can't be changed later.", { exact: true });
  await expect(forGood).toBeVisible();
  await expect(forGood).toHaveCSS("font-weight", "600");
  // At a phone's width the dialog fills the screen (harness.ts shots: its check runs there, pictures or not).
  await shots(page, testInfo, "new-home", () => expect.poll(() => dialog.evaluate((element) => Math.round(element.getBoundingClientRect().width))).toBe(390));

  const made = answered(page, "POST", "/api/workspaces");
  await create.click();
  const answer = await made;
  expect(answer.ok(), await answer.text()).toBe(true);
  slug = String((await answer.json()).data.attributes.slug);
  expect(slug, "the address asked for").toBe(wanted);
  await expect(page).toHaveURL(new RegExp(`/w/${slug}(?:[?#]|$)`, "u"));
  await pastIntro(page);
  await expect(shell.sidebar(page).getByRole("button", { name: `Home: ${homeName}. Switch home` })).toBeVisible();
  await expect(newHomeDialog(page)).toHaveCount(0);

  // The person's welcome chat with Mercbot, the home's main bot, open, and the home's everyone chat, named after the
  // home, the first row under Rooms. (What a new home starts with, just Mercbot, that chat at its welcome's start and
  // the everyone chat: tests/server/welcomeChat.integration.test.js.)
  await expect(shell.section(page, "Rooms").getByRole("listitem").getByRole("button").first()).toHaveAccessibleName(homeName);
  await expect(shell.chatRow(page, "Mercbot")).toBeVisible();
  await expect(shell.chat(page)).toHaveAttribute("aria-label", "Mercbot");
});

// A person in no home yet (D-295): nobody gets a home made for them, so Mercbot's main address asks for their first
// one, as a conversation (D-322): a big Mercbot asks one question at a time, each field taking the keyboard as it shows.
// First the person's own name, which their bots call them by (D-304), kept when it is already theirs; then where they
// are, kept as the browser guessed it; then Amazing! or
// Classic while this browser hasn't chosen; then the home's name; last its web address, made from the name, said in bold
// to be for good. The person's list of homes is answered empty once, as for someone with none; the homes the screen makes
// are real, and the test deletes them. An address another home has is said to be taken in place, and nothing is made.
test("someone in no home makes their first one on Mercbot's first screen, one question at a time, and is told in place of an address taken", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const stamp = Date.now().toString(36);
  const wanted = `first-${stamp}`;
  const made: string[] = [];
  const next = page.getByRole("button", { name: "Next", exact: true });
  // This device hasn't chosen Amazing! or Classic as the test's first page opens (shellPreferences.js, its
  // localStorage), so the first walk is asked and the second, on the same device, isn't.
  await page.addInitScript(() => {
    if (window.sessionStorage.getItem("e2e.modeUnchosen")) return;
    window.sessionStorage.setItem("e2e.modeUnchosen", "1");
    const kept = JSON.parse(window.localStorage.getItem("mercbot.shell") || "{}");
    window.localStorage.setItem("mercbot.shell", JSON.stringify({ ...kept, mode: "" }));
  });
  /** Mercbot's main address as someone in no home sees it: their homes read once as none. */
  async function startWithNoHome() {
    await page.route("**/api/workspaces", (route) => (route.request().method() === "GET"
      ? route.fulfill({ status: 200, contentType: "application/vnd.api+json", body: JSON.stringify({ data: [] }) })
      : route.fallback()), { times: 1 });
    await page.goto("/");
    const screen = page.getByRole("main");
    await expect(screen.getByRole("heading", { name: "Hi! I'm Mercbot. What should I call you?" })).toBeVisible();
    return screen;
  }
  /**
   * The questions before the web address answered on `screen`: the person's name, Amazing! or Classic where `askedMode`
   * (Classic chosen, and kept on this device), `homeName`.
   */
  async function upToTheAddress(screen: Locator, homeName: string, { askedMode }: { askedMode: boolean }) {
    const person = screen.getByRole("textbox", { name: "Your name" });
    await expect(person, "the person's name has the keyboard").toBeFocused();
    if (!(await person.inputValue())) await person.fill("Pat Lee");
    const first = (await person.inputValue()).trim().split(/\s+/u)[0];
    await next.click();
    // Where they are, the country pre-chosen from the browser (country-first.spec.ts walks it): kept.
    await expect(screen.getByRole("heading", { name: "Where are you? I'll keep things local for you." })).toBeVisible();
    await expect(screen.getByRole("combobox", { name: "Country", exact: true })).not.toHaveValue("");
    await next.click();
    const askedName = screen.getByRole("heading", { name: "What shall we call your home?" });
    const modeQuestion = screen.getByRole("heading", { name: `Nice to meet you, ${first}! How do you want to use me?` });
    if (askedMode) {
      await expect(modeQuestion).toBeVisible();
      const classic = screen.getByRole("button", { name: /^Classic/u });
      await expect(classic).toHaveAttribute("aria-pressed", "false");
      await classic.click();
      await expect(askedName).toBeVisible();
      expect(await page.evaluate(() => JSON.parse(window.localStorage.getItem("mercbot.shell") || "{}").mode), "Classic kept on this device").toBe("classic");
    }
    await expect(askedName).toBeVisible();
    await expect(modeQuestion, "the mode is asked only while this device hasn't chosen").toHaveCount(0);
    const name = screen.getByRole("textbox", { name: "Home name" });
    await expect(name, "the home's name has the keyboard").toBeFocused();
    await name.fill(homeName);
    await next.click();
    await expect(screen.getByRole("heading", { name: "And its web address?" })).toBeVisible();
    const address = screen.getByRole("textbox", { name: "Web address" });
    await expect(address, "the address has the keyboard").toBeFocused();
    return address;
  }
  /** Create home pressed on `screen`: the address JSKIT gave the home. */
  async function create(screen: Locator) {
    const creating = answered(page, "POST", "/api/workspaces");
    await screen.getByRole("button", { name: "Create home", exact: true }).click();
    const answer = await creating;
    expect(answer.ok(), await answer.text()).toBe(true);
    const slug = String((await answer.json()).data.attributes.slug);
    made.push(slug);
    return slug;
  }
  // The person's country and currency, which Create home saves, put back after as the fixtures have them.
  const me = String((await knex("workspaces").where({ slug: "you" }).first()).owner_user_id);
  const country = await knex("person_countries").where({ user_id: me }).first("country");
  const { currency_code: currency } = await knex("user_settings").where({ user_id: me }).first("currency_code");
  cleanup.after(async () => {
    for (const slug of made) await removeMadeHome(knex, slug, page);
    if (country) await knex("person_countries").where({ user_id: me }).update({ country: country.country });
    await knex("user_settings").where({ user_id: me }).update({ currency_code: currency });
    await knex.destroy();
  });
  const screen = await startWithNoHome();
  const address = await upToTheAddress(screen, `First ${stamp}`, { askedMode: true });
  // The web address starts from the home's name, as JSKIT keeps it.
  await expect(address).toHaveValue(wanted);
  const forGood = screen.getByText("This web address can't be changed later.", { exact: true });
  await expect(forGood).toBeVisible();
  await expect(forGood).toHaveCSS("font-weight", "600");
  await address.fill(`First ${stamp}`);
  // The web address on a line of its own, without https://, the typed part in bold.
  const where = screen.locator(".mb-home-address__where");
  await expect(where).toHaveText(`${new URL(page.url()).host}/w/${wanted}`);
  await expect(where.locator("strong")).toHaveText(wanted);
  expect(await where.evaluate((line) => line.getBoundingClientRect().height <= Number.parseFloat(getComputedStyle(line).lineHeight) + 1), "one line").toBe(true);
  await shots(page, testInfo, "first-home", () => expect(screen.getByRole("button", { name: "Create home", exact: true })).toBeVisible());
  expect(await create(screen)).toBe(wanted);
  await expect(page).toHaveURL(new RegExp(`/w/${wanted}(?:[?#]|$)`, "u"));
  await pastIntro(page);
  await expect(shell.sidebar(page).getByRole("button", { name: `Home: First ${stamp}. Switch home` })).toBeVisible();

  // The same address again: the screen says it's taken, in place, and makes nothing.
  const again = await startWithNoHome();
  const addressAgain = await upToTheAddress(again, `Second ${stamp}`, { askedMode: false });
  await addressAgain.fill(wanted);
  const asked = answered(page, "GET", `/api/home-addresses/${wanted}`);
  await again.getByRole("button", { name: "Create home", exact: true }).click();
  expect(await (await asked).json()).toEqual({ slug: wanted, free: false });
  await expect(again.getByText("Another home has this web address: choose another.", { exact: true })).toBeVisible();
  await expect(page, "nothing is made").toHaveURL(new URL("/", page.url()).href);
  expect(await knex("workspaces").where({ slug: `${wanted}-2` }).count({ n: "*" })).toEqual([{ n: "0" }]);
});
