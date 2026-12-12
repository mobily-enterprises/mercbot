import type { Knex } from "knex";
import type { Locator, TestInfo } from "@playwright/test";
import { FADED, answered, connectTestDb, expect, expectRefusal, homeApi, homeWithBen, makeChat, openShell, personChat, seedChat, seedMessage, shell, test, type Page, keepShot } from "./harness";

// Rooms, People and Bots (D-117), on the Test Preview target, in a home of each test's own with a second person, Ben
// Rossi, and two bots, Chef and Shopper, and what its first open makes (harness.ts homeOpened): Calendar with its bot
// Planner (D-277), and a main bot when none of its own is. A person's own copy has one person who signs in (D-81), so Ben never opens a
// page here: what he makes is seeded as the server writes it, and "another person" is the owner looking at Ben's.
// A public room made with New room has its maker in it and its start line, and opens Invite at once; its maker can leave
// it, empty and faded; Ben's chat with a bot and his chats with others aren't the owner's to open (404). (Ben's public
// room joined by opening it, a private room's Invite, and a person's private chat from People are chats-people.spec.ts's;
// Bots' + opening Add bots is add-bots-describe.spec.ts's and team-add.spec.ts's.) Then the density the sidebar is for: at
// 1280 by 800, a home of 8 people, 10 rooms and 20 bots, with its 3 starter apps in Apps for everyone (D-35,
// 2026-12-07), shows most of itself on one screen, and folded sections show only what needs the person; screenshots of both are the output, with the rows counted in the test's annotations.
// Each test deletes the home and the people it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/rooms-people-bots.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

/**
 * A home of the test's own (harness.ts homeWithBen), with `people` more members (the first Ben Rossi) and `bots` of the
 * owner's (Chef and Shopper unless more are asked for, then Bot 03…), the first of them the home's main bot when `main`.
 */
const homeWith = (page: Page, knex: Knex, options: { people?: number; bots?: number; main?: boolean } = {}) => homeWithBen(page, knex, { bots: 2, ...options });
type Home = Awaited<ReturnType<typeof homeWith>>;

/** New room from Rooms' +, `kind` chosen and named `name`, then Create: resolves with the room the server made. */
async function newRoom(page: Page, home: Home, kind: "Public" | "Private", name: string) {
  await shell.section(page, "Rooms").getByRole("button", { name: "New room", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "New room" });
  await dialog.getByRole("radiogroup", { name: "Who can open it" }).getByRole("radio", { name: new RegExp(`^${kind}`, "u") }).check();
  await dialog.getByRole("textbox", { name: "Name" }).fill(name);
  const made = answered(page, "POST", `/api${home.path}/chats`);
  await dialog.getByRole("button", { name: "Create room", exact: true }).click();
  const { chat } = await (await made).json();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${chat.id}\\b`, "u"));
  return chat;
}

test("a public room made with New room opens with its maker in it and their start line, and opens Invite", async ({ page }) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  try {
    home = await homeWith(page, knex);
    await openShell(page, "", home.path);

    // The owner's public room, open, with their start line (who is in it, and the line as the server writes it:
    // tests/server/rooms.integration.test.js).
    const title = `Picnic ${home.stamp}`;
    const room = await newRoom(page, home, "Public", title);
    const ownerName = String(room.people[0].name);
    await expect(shell.chat(page).getByText(`${ownerName} started this room.`, { exact: true })).toBeVisible();
    const row = shell.chatRow(page, title);
    await expect(row).toHaveAttribute("aria-current", "page");
    await expect(row).not.toHaveAccessibleDescription(FADED);
    // Invite opens by itself, as after a private room, so the room gets who answers there; closed, it stays in the
    // header: its people invite people and bots, in a public room too (8ccf7bd).
    const inviting = page.getByRole("dialog", { name: "Invite", exact: true });
    await expect(inviting.getByText(`Everyone in the home can open “${title}” already. Whoever you invite joins it, so it's in their list; a bot answers here.`, { exact: true }))
      .toBeVisible();
    await inviting.getByRole("button", { name: "Close", exact: true }).click();
    await expect(inviting).toBeHidden();
    await expect(shell.chat(page).getByRole("button", { name: "Invite", exact: true })).toBeVisible();
  } finally {
    await home?.remove();
    await knex.destroy();
  }
});

test("a public room's maker leaves it from its header: it stays, with nobody in it, faded in their Rooms", async ({ page }) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  try {
    home = await homeWith(page, knex);
    const api = await homeApi(page, home.path);
    const title = `Picnic ${home.stamp}`;
    const room = await makeChat(page, { title }, home.path);
    await openShell(page, `?chat=${room.id}`, home.path);
    const row = shell.chatRow(page, title);
    await expect(row).toHaveAttribute("aria-current", "page");
    await expect(row).not.toHaveAccessibleDescription(FADED);

    // Its maker leaves with the header's Leave room: the room stays, with nobody in it, faded in their Rooms, and stays
    // left while it's still open.
    await shell.chat(page).getByRole("button", { name: "Leave room", exact: true }).click();
    await expect(shell.question(page).getByText("It's public, so it stays in Rooms, faded, and opening it again brings you back.", { exact: true })).toBeVisible();
    const left = answered(page, "POST", `/api${home.path}/chats/${room.id}/leave`);
    await shell.question(page).getByRole("button", { name: "Leave", exact: true }).click();
    expect((await left).ok()).toBe(true);
    expect(await knex("chat_people").where({ conversation_id: room.id }).count({ count: "*" }).first(), "nobody in it").toEqual({ count: "0" });
    expect(await knex("conversations").where({ id: room.id }).pluck("id").then((ids) => ids.map(String)), "it stays").toEqual([String(room.id)]);
    await expect(row).toHaveAccessibleDescription(FADED);
    expect((await api.get("/chats/public")).chats.map((chat: { id: string }) => String(chat.id))).toEqual([String(room.id)]);

    await expect(row).toHaveAttribute("aria-current", "page");
    await expect(shell.chat(page).getByRole("button", { name: "Leave room", exact: true })).toHaveCount(0);
  } finally {
    await home?.remove();
    await knex.destroy();
  }
});

test("another person's chat with a bot, and their chat with someone else, aren't yours to open", async ({ page }) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  try {
    home = await homeWith(page, knex, { people: 2 });
    const [ben, cara] = home.people;
    // Ben's chat with Chef, and Ben's chat with Cara.
    const bensChef = await seedChat(knex, { homeId: home.homeId, direct: { userId: ben, botId: home.chef } });
    await seedMessage(knex, { homeId: home.homeId, chatId: bensChef.id, userId: ben, body: { text: "Something only Chef should hear" } });
    const benCara = await personChat(knex, home.homeId, ben, cara);

    // By its address, neither is there for the owner, and the first chat opens instead (the server's 404 for each, and
    // neither among the public rooms: tests/server/homes.integration.test.js, rooms.integration.test.js).
    await openShell(page, "", home.path);
    for (const chatId of [bensChef.id, benCara]) {
      expectRefusal(`404 GET /api${home.path}/chats/${chatId}`);
      await page.goto(`${home.path}?chat=${chatId}`);
      await expect(page.getByText("That chat isn't there, or it's private.")).toBeVisible();
      await expect(page).not.toHaveURL(new RegExp(`[?&]chat=${chatId}\\b`, "u"));
    }
    await expect(shell.sidebar(page)).not.toContainText("Something only Chef should hear");
  } finally {
    await home?.remove();
    await knex.destroy();
  }
});

/** A sidebar section's title, which folds it: its name, and while folded how many it hides. */
const sectionTitle = (section: Locator, label: string) => section.getByRole("button", { name: new RegExp(`^${label}( ?\\d+)?$`, "u") });

/** The sidebar's rows, and how many of them show whole in its scrolling part, as the page lays them out. */
const sidebarRows = (page: Page) => shell.sidebar(page).evaluate((nav) => {
  const area = nav.querySelector(".mb-sidebar__bots")!.getBoundingClientRect();
  const rows = [...nav.querySelectorAll(".mb-sidebar__bots .mb-row")].map((row) => row.getBoundingClientRect()).filter((box) => box.height > 0);
  return {
    rows: rows.length,
    visible: rows.filter((box) => box.top >= area.top && box.bottom <= area.bottom).length,
    tallest: Math.max(0, ...rows.map((box) => box.height))
  };
});

async function densityShot(page: Page, testInfo: TestInfo, name: string) {
  await keepShot(page, testInfo.outputPath(`${name}.png`), { animations: "disabled" });
  const counted = await sidebarRows(page);
  testInfo.annotations.push({ type: "sidebar rows", description: `${name}: ${counted.visible} of ${counted.rows} rows in view, each at most ${counted.tallest}px` });
  return counted;
}

// The person's ask (plan 4.1, density): a realistic home, 8 people, 10 rooms and 20 bots, mostly on one laptop screen.
test("at 1280 by 800, a home of 8 people, 10 rooms and 20 bots shows most of itself, and folded sections only what needs you", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    // 19 of the owner's, and Planner, its Calendar's (D-277).
    home = await homeWith(page, knex, { people: 7, bots: 19, main: true });
    const h = home;
    // Ten rooms the owner is in, one with unread news for them.
    const rooms: string[] = [];
    for (let at = 0; at < 10; at += 1) {
      rooms.push((await seedChat(knex, { homeId: h.homeId, title: `Room ${at + 1} ${h.stamp}`, people: [h.owner, h.people[at % 7]], madeBy: h.owner })).id);
    }
    await knex("chat_people").where({ conversation_id: rooms[9], user_id: h.owner }).update({ unread: true });
    // Talked with lately: three people and five bots (the main bot among them); two people and a bot a month ago.
    for (const person of h.people.slice(0, 3)) await personChat(knex, h.homeId, h.owner, person);
    const old = await Promise.all(h.people.slice(3, 5).map((person) => personChat(knex, h.homeId, h.owner, person)));
    for (const bot of h.bots.slice(0, 5)) await seedChat(knex, { homeId: h.homeId, direct: { userId: h.owner, botId: bot } });
    // The bots were made a month ago, as in a home in use: a bot made in the last 14 days always shows (4c94837).
    await knex("bots").where({ workspace_id: h.homeId }).update({ created_at: knex.raw("now() - interval '30 days'") });
    old.push((await seedChat(knex, { homeId: h.homeId, direct: { userId: h.owner, botId: h.bots[5] } })).id);
    await knex("conversations").whereIn("id", old).update({ last_activity_at: knex.raw("now() - interval '30 days'") });

    await openShell(page, `?chat=${rooms[0]}`, h.path);
    const rooms_ = shell.section(page, "Rooms");
    const people = shell.section(page, "People");
    const bots = shell.section(page, "Bots");
    const apps = shell.section(page, "Apps");
    await expect(shell.rows(rooms_)).toHaveCount(10);
    // People: all seven, as a section of seven or fewer shows every entry (4c94837); Bots: the five talked with lately,
    // then "15 more".
    await expect(shell.rows(people)).toHaveCount(7);
    await expect(people.getByRole("button", { name: /^\d+ more$/u })).toHaveCount(0);
    await expect(shell.rows(bots)).toHaveCount(5);
    await expect(bots.getByRole("button", { name: "15 more" })).toBeVisible();
    // Apps: the home's starter apps (homeOpened), live, none pinned.
    await shell.expectRows(apps, ["Calendar", "Contacts", "To-dos"]);

    const expanded = await densityShot(page, testInfo, "density-expanded");
    expect(expanded.rows, "3 apps, 10 rooms, 7 people and 5 bots").toBe(25);
    expect(expanded.tallest, "single-line rows").toBeLessThanOrEqual(36);
    expect(expanded.visible, "most of the home: 14 of 25 rows").toBe(14);

    // Each section folded by its title: only what needs the person shows, the open room and the unread one, with the
    // count of what each hides.
    const sections = [[rooms_, "Rooms"], [people, "People"], [bots, "Bots"], [apps, "Apps"]] as const;
    for (const [section, label] of sections) {
      const title = sectionTitle(section, label);
      await title.click();
      await expect(title).toHaveAttribute("aria-expanded", "false");
    }
    // Folded, each title names how many it hides.
    await expect(shell.rows(rooms_)).toHaveCount(2);
    await expect(sectionTitle(rooms_, "Rooms")).toHaveAccessibleName(/^Rooms ?8$/u);
    await expect(shell.rows(people)).toHaveCount(0);
    await expect(sectionTitle(people, "People")).toHaveAccessibleName(/^People ?7$/u);
    await expect(shell.rows(bots)).toHaveCount(0);
    await expect(sectionTitle(bots, "Bots")).toHaveAccessibleName(/^Bots ?20$/u);
    await expect(shell.rows(apps)).toHaveCount(0);
    await expect(sectionTitle(apps, "Apps")).toHaveAccessibleName(/^Apps ?3$/u);
    const folded = await densityShot(page, testInfo, "density-folded");
    expect(folded.rows).toBe(2);
    expect(folded.visible, "everything shown is in view").toBe(folded.rows);

    // Folding is kept on the device for the home: a reload shows the sections folded still.
    await page.reload();
    await expect(sectionTitle(rooms_, "Rooms")).toHaveAttribute("aria-expanded", "false");
    for (const [section, label] of sections) await sectionTitle(section, label).click();
    await expect(shell.rows(rooms_)).toHaveCount(10);
  } finally {
    await home?.remove();
    await knex.destroy();
  }
});
