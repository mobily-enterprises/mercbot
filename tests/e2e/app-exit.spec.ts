import { HOME, PRACTICE_BANNER, botNamed, cleanupAfterEach, connectTestDb, deleteBot, directChat, expect, homeApi, keepShot, makeChat, openShell, practiceBanner, shell, test, type Page } from "./harness";
import { homeAdditions } from "../support/homeAdditions.mjs";
import { bar } from "./appBar";

// Leaving an app and BotApp Center (D-106, D-123, D-202), on the Test Preview target: its fixtures give the owner's home
// the bots Otto and Vera, the person's direct chat with Vera, and a published Contacts app pinned in the sidebar, whose
// list (Ana Ruiz, Ben Okafor, Carla Mendes) opens each person's record and whose tabs are People and Stages. An app opens
// one way (D-202): on its own screen above the bar of open apps, whose close goes back to the chats and keeps it open.
// BotApp Center's close is the close of the whole apps area, named for where it goes (a chat by its name: a direct chat's
// is its bot's), and one click leaves for the place it was entered from. An app's address opened as a page (a deep link,
// a bookmark) moves between its places replacing its history entry, and its close goes to the home's chats. The tests
// change no records; the last installs the Stock template and makes it a draft never published, as the Builder leaves one. Screenshots of BotApp Center's close, its
// name showing, light, dark and at a phone's width, are the output. The last takes away what it made after it: the room,
// and the app with the table and the bot its install brought (tests/support/homeAdditions.mjs).
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/app-exit.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

// The app's close: the shell's button in the app's bar, a close named for where it goes.
const close = (page: Page) => page.getByTestId("jskit-shell-back");
const position = (page: Page) => page.evaluate(() => Number(window.history.state?.position));
/** The sidebar's BotApp Center row. */
const botAppCenter = (page: Page) => shell.sidebar(page).getByRole("button", { name: "BotApp Center", exact: true });

async function expectClose(page: Page, name: string) {
  await expect(close(page)).toHaveAttribute("aria-label", name);
  await expect(close(page)).toHaveAttribute("data-action", "close");
}

// The close with its name showing, for the screenshots.
async function showName(page: Page, name: string) {
  await close(page).hover();
  await expect(page.getByRole("tooltip").filter({ hasText: name })).toBeVisible();
}

// `count` places a person opens in the app, one after another: a person's record, and the People and Stages tabs, from
// step `from` of the round (1 starts on a record). Each is a place of its own, taking the open history entry's place.
async function useTheApp(page: Page, count: number, from = 0) {
  const row = (name: string) => page.getByRole("row", { name: new RegExp(name, "u") });
  // A computer's window shows the app's places as its rail of links (D-168).
  const tab = (name: string) => page.getByRole("navigation", { name: "App" }).getByRole("link", { name });
  const record = (name: string) => [() => row(name).click(), /\/apps\/contacts\/edit\/\w+$/u] as const;
  const people = () => [() => tab("People").click(), /\/apps\/contacts\/list$/u] as const;
  const stages = () => [() => tab("Stages").click(), /\/apps\/contacts\/stages$/u] as const;
  const round = [record("Ana Ruiz"), people(), record("Ben Okafor"), stages(), people(), record("Carla Mendes"), stages(), people()];
  const steps = [...round, ...round, ...round].slice(from, from + count);
  for (const [act, address] of steps) {
    const before = page.url();
    await act();
    await expect(page).toHaveURL(address);
    expect(page.url()).not.toBe(before);
  }
}

test("a deep link to a record is left for the home's chats in one click", async ({ page }) => {
  const response = await page.request.get(`/api${HOME}/app-data/tables/contacts/records?size=50`);
  expect(response.ok()).toBe(true);
  const { table, records } = await response.json();
  const name = table.fields.find((field: { key: string }) => field.key === "name").id;
  const ben = records.find((record: Record<string, unknown>) => record[name] === "Ben Okafor");

  await page.goto(`${HOME}/apps/contacts/edit/${ben.id}`);
  await expect(page.getByRole("textbox", { name: /Name/u })).toHaveValue("Ben Okafor");
  const opened = await position(page);
  // A record's screen is below the app's top level (since the fixtures' shared screen shapes, 30 Nov): there the
  // shell's button is Up (D-167); on a top-level screen it's the close.
  await expect(close(page)).toHaveAttribute("data-action", "up");
  // People, Ben Okafor's record, Stages, People: the rail's places replace the open entry, and a record opened from a
  // list is an entry of its own, so Back comes back to the list (appNavigation.js MOVES): one more entry in all.
  await useTheApp(page, 4, 1);
  expect(await position(page)).toBe(opened + 1);
  await expectClose(page, "Back to Mercbot");

  // The close takes the open entry's place with the home's chats.
  await close(page).click();
  await expect(page).toHaveURL(new RegExp(`${HOME}$`, "u"));
  await expect(shell.sidebar(page)).toBeVisible();
  expect(await position(page)).toBe(opened + 1);
});

/** BotApp Center, entered from the person's direct chat with Vera: that chat's address. */
async function centreFromVera(page: Page) {
  const vera = await directChat(page, String((await botNamed(page, "Vera")).id));
  await openShell(page, `?chat=${vera.id}`);
  await expect(shell.chat(page).getByRole("textbox", { name: "Message Vera" })).toBeVisible();
  const chatUrl = page.url();
  await botAppCenter(page).click();
  await expect(page).toHaveURL(new RegExp(`${HOME}/apps$`, "u"));
  return chatUrl;
}

test("BotApp Center entered from a chat has a close named for that chat, in view in light, dark and on a phone", async ({ page }, testInfo) => {
  await centreFromVera(page);
  await expectClose(page, "Back to Vera");
  await showName(page, "Back to Vera");
  await keepShot(page, testInfo.outputPath("app-exit-light.png"), { animations: "disabled" });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await keepShot(page, testInfo.outputPath("app-exit-dark.png"), { animations: "disabled" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(close(page)).toBeInViewport();
  await showName(page, "Back to Vera");
  await keepShot(page, testInfo.outputPath("app-exit-phone-dark.png"), { animations: "disabled" });
});

test("Ctrl+[ in BotApp Center goes back to the chat it was entered from", async ({ page }) => {
  const chatUrl = await centreFromVera(page);
  await expectClose(page, "Back to Vera");
  // No tooltip open when Ctrl+[ is pressed.
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.keyboard.press("Control+BracketLeft");
  await expect(page).toHaveURL(chatUrl);
  await expect(shell.chat(page).getByRole("textbox", { name: "Message Vera" })).toBeVisible();
});

test("an app opened from BotApp Center comes up on its own screen above the bar, and its close goes back to the chats", async ({ page }) => {
  await centreFromVera(page);
  // From BotApp Center, Contacts comes up on its own screen above the bar, in the home's page; its close says so.
  await page.getByTestId("app-tile-contacts").click();
  await expect(page).toHaveURL(new RegExp(`${HOME}(\\?|$)`, "u"));
  const contacts = page.frameLocator('[data-testid="switcher-frame-contacts"]');
  await expect(contacts.getByText("Ben Okafor").first()).toBeVisible();
  await expect(contacts.getByTestId("jskit-shell-back")).toHaveAttribute("aria-label", "Back to chats");
  await contacts.getByTestId("jskit-shell-back").click();
  await expect(bar(page).getByTestId("switcher-chats")).toHaveAttribute("aria-current", "page");
});

/**
 * App `appId` as the Builder leaves an app it made: a draft, never published. An install from Get BotApps is published
 * at once (D-293), so its one version is made the draft again.
 */
async function neverPublished(knex: ReturnType<typeof connectTestDb>, appId: string) {
  const { live_version_id: versionId } = await knex("apps").where({ id: appId }).first("live_version_id");
  if (versionId === null) return; // its publishing refused (its tests failing here), it's a draft already
  await knex("app_versions").where({ id: versionId }).update({ number: null, published_at: null });
  await knex("apps").where({ id: appId }).update({ live_version_id: null, draft_version_id: versionId });
}

// A close goes back one level (D-123, D-158, D-202), as the owner met it: a room, then BotApp Center, whose draft tile opens
// the draft above the bar. The app is a Stock template installed for the test and made a draft never published (its tabs
// By location and Items), a copy of its own (again) when an earlier file installed Stock in the home, and the room one
// made for it, so whatever ran before, the path is the same. Both go when it ends.
test("from a room, BotApp Center's close goes to the room, and an app's draft opens from its tile above the bar", async ({ page }) => {
  const knex = connectTestDb();
  cleanup.after(() => knex.destroy());
  const additions = await homeAdditions(knex);
  cleanup.after(async () => {
    // Left first, so the page doesn't go on reading what goes (the API guard would see that).
    await page.goto("about:blank");
    const { bots, chats } = await additions.made(knex);
    for (const id of bots) await deleteBot(page, id);
    for (const id of chats) await (await homeApi(page)).del(`/chats/${id}`);
    await additions.remove(knex);
  });
  const title = `Pets ${Date.now().toString(36)}`;
  await makeChat(page, { title });
  const { app } = await (await homeApi(page)).post("/apps-templates/stock/install", { again: true });
  await neverPublished(knex, app.id);
  await openShell(page);
  await shell.chatRow(page, title).click();
  await expect(page).toHaveURL(/[?&]chat=/u);
  await expect(shell.chat(page).getByRole("textbox", { name: `Message ${title}` })).toBeVisible();
  const roomUrl = page.url();
  const appsAddress = new RegExp(`${HOME}/apps$`, "u");

  await botAppCenter(page).click();
  await expect(page).toHaveURL(appsAddress);
  await expectClose(page, `Back to ${title}`);
  // BotApp Center's own close: the room in one press.
  await close(page).click();
  await expect(page).toHaveURL(roomUrl);
  await expect(shell.chat(page).getByRole("textbox", { name: `Message ${title}` })).toBeVisible();

  // An app never published opens its draft from its tile, above the bar, where it's previewed and published.
  await botAppCenter(page).click();
  await page.getByTestId(`app-tile-${app.slug}`).click();
  const draft = page.frameLocator(`[data-testid="switcher-frame-${app.slug}"]`);
  await expect(page.getByTestId(`switcher-frame-${app.slug}`)).toHaveAttribute("src", new RegExp(`/apps/${app.slug}\\?version=draft&in=panel&on=layer$`, "u"));
  await expect(draft.getByRole("alert").filter({ hasText: PRACTICE_BANNER })).toBeVisible();
  // On a computer's own screen the app's navigation is its rail of links.
  const places = draft.getByRole("navigation", { name: "App" });
  for (const name of ["By location", "Items"]) {
    await places.getByRole("link", { name }).click();
    await expect(places.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
  }

  // Opened live (a pin, a link) with only a draft, it says so, and its draft is one click away.
  await page.goto(`${HOME}/apps/${app.slug}`);
  const problem = page.getByTestId("app-frame-problem");
  await expect(problem).toContainText("This app hasn't been published yet.");
  await problem.getByRole("link", { name: "Open the draft" }).click();
  await expect(page).toHaveURL(new RegExp(`/apps/${app.slug}\\?version=draft$`, "u"));
  await expect(practiceBanner(page)).toBeVisible();
});
