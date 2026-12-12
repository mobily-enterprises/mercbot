import { answered, connectTestDb, expect, HOME, homeApi, openShell, seedChat, shell, shots, test, type Page } from "./harness";

// Archiving a chat (D-112), on the Test Preview target, with a chat of each test's own in the fixture home, made by the
// person, with Otto in it. Archive, from the chat's row, asks first; the chat is then read-only for everyone in it: a
// banner where the composer was ("This chat is archived, so it's read-only.", with Unarchive), no Invite, and the server
// refuses anything written to it. It moves to the list's Archived chats, collapsed with its count until opened, and
// Chat details says Public · Archived. Another page of the person's sees it at once. Unarchive, from the banner or the
// archived row's menu, makes it a chat to write in again. Screenshots light, dark and phone of the archived chat are the
// output. Each test deletes the chat it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/chats-archive.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const BANNER = "This chat is archived, so it's read-only.";
const banner = (page: Page) => shell.chat(page).getByRole("status").filter({ hasText: BANNER });
const archivedChats = (page: Page) => shell.sidebar(page).getByRole("region", { name: "Archived chats" });

type Db = ReturnType<typeof connectTestDb>;

let knex: Db;
let chatId = "";
test.beforeEach(() => {
  knex = connectTestDb();
  chatId = "";
});
test.afterEach(async ({ page }) => {
  if (page.url() !== "about:blank") await page.goto("about:blank");
  if (chatId) await knex("conversations").where({ id: chatId }).del();
  await knex.destroy();
});

/** A chat of the test's own in the fixture home, made by the person, with Otto in it, open on `page`. */
async function tripChat(page: Page) {
  const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
  const me = String(home.owner_user_id);
  const otto = String((await knex("bots").where({ workspace_id: home.id, name: "Otto" }).first()).id);
  const title = `Trip ${Date.now().toString(36)}`;
  chatId = String((await seedChat(knex, { homeId: String(home.id), title, people: [me], bots: [otto], madeBy: me })).id);
  await openShell(page, `?chat=${chatId}`);
  await expect(shell.composer(page)).toBeVisible();
  return { me, title, path: `/api${HOME}/chats/${chatId}` };
}

test("Archive, from the chat's row, asks first and makes the chat read-only on every page of the person's", async ({ page, context }, testInfo) => {
  const { me, title, path } = await tripChat(page);
  // Its people invite people and bots, in a public room too (8ccf7bd).
  await expect(shell.chat(page).getByRole("button", { name: "Invite", exact: true })).toBeVisible();
  // Another page of the person's, with the same chat open.
  const other = await context.newPage();
  await openShell(other, `?chat=${chatId}`);
  await expect(shell.composer(other)).toBeVisible();

  await shell.chatRow(page, title).click({ button: "right" });
  await shell.menuItems(page).filter({ hasText: /^Archive$/u }).click();
  const question = shell.question(page, `Archive “${title}”?`);
  await expect(question).toBeVisible();
  await expect(question.getByText("It stays readable for everyone in it, and no one can write in it until it's unarchived.", { exact: true })).toBeVisible();
  const archived = answered(page, "POST", `${path}/archive`);
  await question.getByRole("button", { name: "Archive", exact: true }).click();
  const { chat } = await (await archived).json();
  const row = await knex("conversations").where({ id: chatId }).first();
  expect([new Date(chat.archivedAt).getTime(), String(row.archived_by)]).toEqual([row.archived_at.getTime(), me]);

  // Read-only, with Unarchive where the composer was, on both pages.
  for (const shown of [page, other]) {
    await expect(banner(shown)).toBeVisible();
    await expect(banner(shown).getByRole("button", { name: "Unarchive", exact: true })).toBeVisible();
    await expect(shell.composer(shown)).toHaveCount(0);
    await expect(shell.chat(shown).getByRole("button", { name: /^Invite/u })).toHaveCount(0);
  }
  await shots(page, testInfo, "archived-banner", () => expect(banner(page)).toBeVisible());
  // The server refuses anything written to it: every write route (botsRouteGuard.test.js), a message through the real
  // server (archiveChats.integration.test.js).
  await other.close();
});

test("an archived chat sits in Archived chats, collapsed with its count, and its row says it's read-only, on every page", async ({ page, context }) => {
  const { title } = await tripChat(page);
  const other = await context.newPage();
  await openShell(other, `?chat=${chatId}`);
  await (await homeApi(page)).post(`/chats/${chatId}/archive`);
  await expect(banner(page)).toBeVisible();

  await expect(shell.chatRow(page, title)).toHaveCount(0);
  const section = archivedChats(page);
  const toggle = section.getByRole("button", { name: /^Archived chats/u });
  if ((await toggle.getAttribute("aria-expanded")) === "true") await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // Collapsed, it names its count.
  await expect(toggle).toHaveAccessibleName("Archived chats 1");
  await toggle.click();
  const archivedRow = section.getByRole("button", { name: `${title}, archived`, exact: true });
  await expect(archivedRow, "its tooltip").toHaveAttribute("title", `${title}\nArchived · read-only`);
  await expect(archivedChats(other).getByRole("button", { name: /^Archived chats/u })).toBeVisible();
  await other.close();
});

test("an archived chat's details say Public · Archived, with Unarchive in place of Archive", async ({ page }) => {
  const { title } = await tripChat(page);
  await (await homeApi(page)).post(`/chats/${chatId}/archive`);
  await expect(banner(page)).toBeVisible();
  await shell.chatChip(page, title).click();
  const details = shell.details(page, "Chat details");
  await expect(details.getByText("Public · Archived", { exact: true })).toBeVisible();
  await expect(details.getByRole("button", { name: "Unarchive", exact: true })).toBeVisible();
  await expect(details.getByRole("button", { name: "Archive", exact: true })).toHaveCount(0);
});

test("Unarchive from the banner makes it a chat to write in again, back in the list, on every page", async ({ page, context }) => {
  const { title, path } = await tripChat(page);
  const other = await context.newPage();
  await openShell(other, `?chat=${chatId}`);
  await (await homeApi(page)).post(`/chats/${chatId}/archive`);
  for (const shown of [page, other]) await expect(banner(shown)).toBeVisible();

  const unarchived = answered(page, "POST", `${path}/unarchive`);
  await banner(page).getByRole("button", { name: "Unarchive", exact: true }).click();
  expect((await (await unarchived).json()).chat.archivedAt).toBeNull();
  for (const shown of [page, other]) {
    await expect(banner(shown)).toHaveCount(0);
    await expect(shell.composer(shown)).toBeVisible();
    await expect(shell.chatRow(shown, title)).toBeVisible();
    await expect(archivedChats(shown)).toHaveCount(0);
  }
  expect((await knex("conversations").where({ id: chatId }).first()).archived_at).toBeNull();
  await other.close();
});

test("an archived chat archived from another page is unarchived from its archived row's menu, which offers only Unarchive of those", async ({ page, context }) => {
  const { title, path } = await tripChat(page);
  const other = await context.newPage();
  await openShell(other, `?chat=${chatId}`);
  // Archived from the other page: this one sees it at once.
  await (await homeApi(other)).post(`/chats/${chatId}/archive`);
  await expect(banner(page)).toBeVisible();
  const section = archivedChats(page);
  const toggle = section.getByRole("button", { name: /^Archived chats/u });
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  await section.getByRole("button", { name: `${title}, archived`, exact: true }).click({ button: "right" });
  await expect(shell.menuItems(page).filter({ hasText: /^Unarchive$/u })).toBeVisible();
  await expect(shell.menuItems(page).filter({ hasText: /^(Archive|Pin|Rename room)$/u })).toHaveCount(0);
  const again = answered(page, "POST", `${path}/unarchive`);
  await shell.menuItems(page).filter({ hasText: /^Unarchive$/u }).click();
  expect((await again).status()).toBe(200);
  await expect(shell.composer(page)).toBeVisible();
  await expect(shell.chatRow(page, title)).toBeVisible();
  await other.close();
});
