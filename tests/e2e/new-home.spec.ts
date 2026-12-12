import type { Locator, TestInfo } from "@playwright/test";
import { answered, connectTestDb, expect, homeApi, openShell, pastIntro, shell, test, type Page, keepShot } from "./harness";

// New home (D-36, D-109, D-112) as a person meets it, on the Test Preview target. Create a home opens New home, which
// asks only the home's name and address: no choice of who it's for or of how bots are shared, no teams, no cards, nothing that says
// "A team" (a team is only ever a set of bots, D-105). Create home makes it and goes there, and it starts with just
// Mercbot and two chats: the person's welcome chat with it (D4), open, and the home's everyone chat, its default room
// (D-294), named after the home, the first row under Rooms; no other bot. Screenshots light, dark and phone. The test
// deletes the home it makes. New home asks the home's address too, following the name, said to be for good (D-295); and
// someone in no home makes their first one on Mercbot's first screen.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/new-home.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const newHomeDialog = (page: Page) => page.getByRole("dialog", { name: "New home" });

/**
 * Light, dark (transitions off), then light at phone width, 390 by 844, with `ready` waited for there; `atPhone` then
 * does what else is to be seen at that width.
 */
async function shots(page: Page, testInfo: TestInfo, name: string, ready?: Locator, atPhone?: () => Promise<unknown>) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await keepShot(page, testInfo.outputPath(`${name}-${scheme}.png`));
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  if (ready) await expect(ready).toBeVisible();
  await keepShot(page, testInfo.outputPath(`${name}-phone.png`));
  await atPhone?.();
  if (size) await page.setViewportSize(size);
}

/** Create a home, from the home menu: New home. */
async function openNewHome(page: Page) {
  await openShell(page);
  await shell.sidebar(page).getByRole("button", { name: /^Home: .+\. Switch home$/u }).click();
  await page.getByText("Create a home").click();
  const dialog = newHomeDialog(page);
  await expect(dialog.getByRole("heading", { name: "New home" })).toBeVisible();
  return dialog;
}

/** Deletes the home called by `slug`, if it was made; its chats go with it (ON DELETE CASCADE). */
async function removeHome(knex: ReturnType<typeof connectTestDb>, slug: string) {
  const home = slug ? await knex("workspaces").where({ slug }).first() : null;
  if (!home) return;
  await knex("bots").where({ workspace_id: home.id }).del();
  await knex("workspace_settings").where({ workspace_id: home.id }).del();
  await knex("workspace_memberships").where({ workspace_id: home.id }).del();
  await knex("workspaces").where({ id: home.id }).del();
}

test("New home asks only the name and the address, and the home starts with just Mercbot and the welcome chat with it", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const homeName = `Plain ${Date.now().toString(36)}`;
  let slug = "";
  try {
    const dialog = await openNewHome(page);
    await expect(dialog.getByText("Your home starts with Mercbot, which helps you add the bots you need.")).toBeVisible();
    const name = dialog.getByRole("textbox", { name: "Name your home" });
    await expect(name, "the name has the keyboard").toBeFocused();
    // Nothing but the name and the address: no choice of who it's for or how bots are shared, no teams, no cards, no
    // Something else.
    await expect(dialog.getByRole("radio")).toHaveCount(0);
    await expect(dialog).not.toContainText(/Who's it for|Just me|Shared|Private|Mixed/u);
    await expect(dialog.locator(".mb-team__choice")).toHaveCount(0);
    await expect(dialog.getByRole("button", { name: /^(?:Busy household|Something else)/u })).toHaveCount(0);
    await expect(dialog).not.toContainText(/\bA team\b/u);
    const create = dialog.getByRole("button", { name: "Create home", exact: true });
    await expect(create).toBeDisabled();
    await name.fill(homeName);
    await expect(create).toBeEnabled();
    // The address follows the name, as JSKIT keeps it, said in bold to be for good (D-295).
    const wanted = homeName.toLowerCase().replace(" ", "-");
    await expect(dialog.getByRole("textbox", { name: "Address" })).toHaveValue(wanted);
    await expect(dialog.getByText(`Your home will be at ${new URL(page.url()).origin}/w/${wanted}`, { exact: true })).toBeVisible();
    await expect(dialog.locator(".mb-home-address__warning strong")).toHaveText("This address can't be changed later.");
    await shots(page, testInfo, "new-home", page.locator(".mb-ctemp--phone"));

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

    // Just Mercbot, the home's main bot, and two chats: the person's welcome chat with it, open, its welcome under way, and
    // the home's everyone chat, named after the home, the first row under Rooms.
    const home = await knex("workspaces").where({ slug }).first();
    await expect.poll(async () => (await knex("bots").where({ workspace_id: home.id })).map((row) => [row.name, row.is_main])).toEqual([["Mercbot", true]]);
    const [main] = await knex("bots").where({ workspace_id: home.id });
    const { chats } = await (await homeApi(page, `/w/${slug}`)).get("/chats?hidden=1&archived=1");
    type Listed = { directBotId: string | null, everyone: boolean, title: string | null, onboardingStep: string | null };
    expect(chats.map((chat: Listed) => [chat.everyone, chat.directBotId == null ? null : String(chat.directBotId), chat.title]).sort())
      .toEqual([[false, String(main.id), null], [true, null, homeName]]);
    expect(chats.find((chat: Listed) => !chat.everyone).onboardingStep, "its welcome is under way").toBeTruthy();
    await expect(shell.section(page, "Rooms").locator("button.mb-row").first()).toHaveAccessibleName(homeName);
    await expect(shell.chatRow(page, "Mercbot")).toBeVisible();
    await expect(shell.chat(page)).toHaveAttribute("aria-label", "Mercbot");
  } finally {
    if (page.url() !== "about:blank") await page.goto("about:blank");
    await removeHome(knex, slug);
    await knex.destroy();
  }
});

// A person in no home yet (D-295): nobody gets a home made for them, so Mercbot's main address asks for their first
// one, its address first, said in bold to be for good, then its name. The person's list of homes is answered empty
// once, as for someone with none; the homes the screen makes are real, and the test deletes them. An address another
// home has is said to be taken in place, and nothing is made.
test("someone in no home makes their first one on Mercbot's first screen, its address first, and is told in place of an address taken", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const stamp = Date.now().toString(36);
  const wanted = `first-${stamp}`;
  const made: string[] = [];
  /** Mercbot's main address as someone in no home sees it: their homes read once as none. */
  async function startWithNoHome() {
    await page.route("**/api/workspaces", (route) => (route.request().method() === "GET"
      ? route.fulfill({ status: 200, contentType: "application/vnd.api+json", body: JSON.stringify({ data: [] }) })
      : route.fallback()), { times: 1 });
    await page.goto("/");
    const screen = page.locator(".mb-first-home");
    await expect(screen.getByRole("heading", { name: "Make your home" })).toBeVisible();
    return screen;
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
  try {
    const screen = await startWithNoHome();
    const address = screen.getByRole("textbox", { name: "Address" });
    await expect(address, "the address has the keyboard").toBeFocused();
    await expect(screen.locator(".mb-home-address__warning strong")).toHaveText("This address can't be changed later.");
    await address.fill(`First ${stamp}`);
    const origin = new URL(page.url()).origin;
    await expect(screen.getByText(`Your home will be at ${origin}/w/${wanted}`, { exact: true })).toBeVisible();
    await screen.getByRole("textbox", { name: "Home name" }).fill(`First ${stamp}`);
    await shots(page, testInfo, "first-home", screen.getByRole("button", { name: "Create home", exact: true }));
    expect(await create(screen)).toBe(wanted);
    await expect(page).toHaveURL(new RegExp(`/w/${wanted}(?:[?#]|$)`, "u"));
    await pastIntro(page);
    await expect(shell.sidebar(page).getByRole("button", { name: `Home: First ${stamp}. Switch home` })).toBeVisible();

    // The same address again: the screen says it's taken, in place, and makes nothing.
    const again = await startWithNoHome();
    await again.getByRole("textbox", { name: "Address" }).fill(wanted);
    await again.getByRole("textbox", { name: "Home name" }).fill(`Second ${stamp}`);
    const asked = answered(page, "GET", `/api/home-addresses/${wanted}`);
    await again.getByRole("button", { name: "Create home", exact: true }).click();
    expect(await (await asked).json()).toEqual({ slug: wanted, free: false });
    await expect(again.getByText("Another home has this address: choose another.", { exact: true })).toBeVisible();
    await expect(page, "nothing is made").toHaveURL(`${origin}/`);
    expect(await knex("workspaces").where({ slug: `${wanted}-2` }).count({ n: "*" })).toEqual([{ n: "0" }]);
  } finally {
    if (page.url() !== "about:blank") await page.goto("about:blank");
    for (const slug of made) await removeHome(knex, slug);
    await knex.destroy();
  }
});
