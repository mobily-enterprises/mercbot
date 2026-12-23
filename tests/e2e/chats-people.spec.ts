import type { Knex } from "knex";
import { FADED, answered, cleanupAfterEach, connectTestDb, expect, expectRefusal, homeApi, homeWithBen, homeWithShopper, openShell, personChat, seedChat, seedMessage, seedMessages, shell, shots, sidebarEntry, test, type Page } from "./harness";

// Chats with people in them (D-112), on the Test Preview target, in a home of each test's own with a second person, Ben
// Rossi (and Cara Bianchi where People's test needs another pair), and two bots, Chef and Shopper, besides its main bot,
// Mercbot, and Planner, the bot of the home's Calendar (D-277), both made by its first open (harness.ts homeOpened,
// D-169). A person's own copy has one person who signs in (D-81), so Ben is a member of the home who never opens a page
// here: what he may open is checked from the owner's side, as the person a chat of his isn't shared with, and through
// the server (the server's tests read it as him, chatMembers.integration.test.js and chatVisibility.integration.test.js).
// The home's everyone chat is the first row under Rooms for everyone in it, with a pin mark, and no one leaves it; a
// public room of Ben's is listed faded in the owner's Rooms and opening it joins them, with his start line and Leave room
// in its header, and a private one is a 404 and never listed; New room is Public unless Private is picked and needs a
// name (each kind's words are tests/client/newChat.vitest.js's), and a private room opens Invite at once, also on a
// phone; its header, composer and details say who can read it; Invite puts people and bots in a public room its people
// are in, and Invite a bot only bots, for someone reading it from outside; People and Bots list the home's other people
// and its bots, each opening the person's private chat with them (never another pair's), with their card in the
// details; leaving a public room leaves it faded, and deleting the last room leaves Rooms empty, with + New room.
// Screenshots light, dark and phone (390 by 844) are the output: the list with the everyone chat, New room, a private
// room of people and a bot with their messages under their names, its header and composer, Chat details' three tabs,
// People and Bots, a member's card and the empty list. Each test deletes the home and the people it makes.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/chats-people.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

type Home = Awaited<ReturnType<typeof homeWithShopper>>;

/**
 * The home's everyone chat (O9, D-294): public, named after the home, with everyone in it and Chef; then the owner's
 * welcome chat with the home's main bot, its welcome over, as the home's first welcome leaves them both. With a chat of
 * their own besides the everyone chat, the owner's page goes straight to the shell.
 */
async function everyoneChat(knex: Knex, home: Home) {
  const everyone = await seedChat(knex, { homeId: home.homeId, everyone: true, title: home.name, people: [home.owner, home.ben], bots: [home.chef] });
  const main = await knex("bots").where({ workspace_id: home.homeId, is_main: true }).first();
  await seedChat(knex, { homeId: home.homeId, direct: { userId: home.owner, botId: String(main.id) } });
  return everyone;
}

/** What a private room is, as its header's lock and its details say it. */
const PRIVATE_LINE = "Only its members can open it, and its bots bring it up only in chats where everyone is also in this room.";
const inviteButton = (page: Page) => shell.chat(page).getByRole("button", { name: /^Invite/u });
/**
 * Chat details lists exactly `names` under People or Bots, in order, each its button's name (the person looking first, as
 * "<name> (you)"); the buttons beside them, Take out and Make leader, aren't members.
 */
async function expectMembers(details: ReturnType<typeof shell.details>, group: "People" | "Bots", names: string[]) {
  const members = details.getByRole("region", { name: group }).getByRole("listitem")
    .getByRole("button", { name: /^(?!Take .+ out of this chat$|Make .+ leader$)/u });
  await expect(members).toHaveCount(names.length);
  for (const [at, name] of names.entries()) await expect(members.nth(at)).toHaveAccessibleName(name);
}

/** The fixtures' person, as the home's chats name them (tests/support/fixtures.mjs; a test's home is theirs). */
const ME = "Robin Ashby";

/** New room, from Rooms' +. */
async function openNewRoom(page: Page) {
  await shell.section(page, "Rooms").getByRole("button", { name: "New room", exact: true }).click();
  const newRoom = page.getByRole("dialog", { name: "New room" });
  await expect(newRoom.getByRole("heading", { name: "New room" })).toBeVisible();
  return newRoom;
}

/**
 * Picks `names` in an open Invite dialog's field, then its Invite. The field is found as the combobox it is: its loading bar
 * is named "Loading options for <label>" (JSKIT's SelectField), which a label match would find as well.
 */
async function invite(page: Page, dialog: ReturnType<Page["getByRole"]>, field: string, names: string[]) {
  for (const name of names) {
    await dialog.getByRole("combobox", { name: field }).fill(name);
    await page.getByRole("option", { name: new RegExp(name, "u") }).click();
  }
  // The field's menu closes, so it covers nothing (a click on the dialog's title), then Invite.
  await dialog.getByRole("heading").first().click();
  await dialog.getByRole("button", { name: "Invite", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("the home's everyone chat is the first row under Rooms for everyone in it, and no one leaves it", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  const everyone = await everyoneChat(knex, home);
  await seedChat(knex, { homeId: home.homeId, title: `Garden ${home.stamp}`, people: [home.owner], bots: [home.chef] });
  await openShell(page, "", home.path);

  // Rooms' first row, above Garden, with a pin mark, no Pinned chats while it's the only one, and what opens with no
  // chat named.
  const first = shell.chatRow(page, home.name);
  await expect(first).toHaveAccessibleName(home.name);
  await expect(first, "its pin mark, heard at the end of its description").toHaveAccessibleDescription(/ Pinned$/u);
  const [everyoneBox, gardenBox] = [await first.boundingBox(), await shell.chatRow(page, `Garden ${home.stamp}`).boundingBox()];
  expect(everyoneBox!.y, "the everyone chat above Garden").toBeLessThan(gardenBox!.y);
  await expect(first.getByLabel("Pinned", { exact: true })).toBeVisible();
  await expect(shell.sidebar(page).getByRole("region", { name: "Pinned chats" })).toHaveCount(0);
  await expect(first).toHaveAttribute("aria-current", "page");
  await expect(shell.chatChip(page, home.name)).toBeVisible();
  await expect(shell.chatRow(page, `Garden ${home.stamp}`)).toBeVisible();
  await shots(page, testInfo, "everyone-list", async () => {
    await shell.chat(page).getByRole("button", { name: "Your chats" }).click();
    await expect(first).toBeVisible();
  });
  await openShell(page, "", home.path);

  // Its menu has no Leave, Unpin, Archive or Delete.
  await first.click({ button: "right" });
  await expect(shell.menuItems(page).first()).toBeVisible();
  for (const absent of ["Leave room", "Unpin", "Archive", "Delete"]) await expect(shell.menuItems(page).filter({ hasText: new RegExp(`^${absent}$`, "u") })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Chat details: everyone in the home, none of them to take out, and no Leave.
  await shell.chatChip(page, home.name).click();
  const details = shell.details(page, "Chat details");
  await expect(details.getByText(`Everyone in ${home.name} is in this chat, for as long as they're in the home.`)).toBeVisible();
  await expectMembers(details, "People", [`${ME} (you)`, "Ben Rossi"]);
  await expect(details.getByRole("button", { name: "Take Ben Rossi out of this chat" })).toHaveCount(0);
  for (const absent of ["Leave room", "Archive", "Delete room"]) await expect(details.getByRole("button", { name: absent, exact: true })).toHaveCount(0);
  // The server refuses its leave too (bots_chat_everyone): chatMembers.integration.test.js.
  expect(await knex("chat_people").where({ conversation_id: everyone.id }).pluck("user_id").then((ids) => ids.map(String).sort()))
    .toEqual([home.owner, home.ben].sort());
});

test("a public room is anyone's in the home to open, faded until they open it, which joins them; a private one is only its members'", async ({ page }) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  await everyoneChat(knex, home);
  // Ben's public room, with his start line, as New room makes it for him.
  const garden = await seedChat(knex, { homeId: home.homeId, title: `Garden ${home.stamp}`, people: [home.ben], bots: [home.chef], madeBy: home.ben });
  await seedMessage(knex, { homeId: home.homeId, chatId: garden.id, kind: "event", userId: home.ben, body: { event: "room_started", text: "Ben Rossi started this room.", authorName: "Ben Rossi" } });
  const surprise = await seedChat(knex, { homeId: home.homeId, kind: "private", title: `Surprise ${home.stamp}`, people: [home.ben], bots: [home.chef] });
  const api = await homeApi(page, home.path);

  // The server opens Ben's public chat to the owner and not his private one (chatVisibility.integration.test.js), and
  // lists the public one, alone, among those to join.
  expect((await api.get("/chats/public")).chats.map((chat: { id: string }) => String(chat.id))).toEqual([garden.id]);

  // In the owner's Rooms the public one is listed faded, saying opening it joins them; the private one isn't there.
  await openShell(page, "", home.path);
  const gardenRow = shell.chatRow(page, `Garden ${home.stamp}`);
  await expect(gardenRow).toHaveAccessibleDescription(FADED);
  await expect(shell.chatRow(page, `Surprise ${home.stamp}, private`)).toHaveCount(0);
  await expect(shell.section(page, "Rooms").getByText(`Surprise ${home.stamp}`)).toHaveCount(0);

  // Opened, it joins them: no Join step, the row isn't faded, they're among its people, and it shows as a member sees
  // it: Ben's start line, and Leave room in its header.
  const joined = answered(page, "POST", `/api${home!.path}/chats/${garden.id}/join`);
  await gardenRow.click();
  expect((await joined).status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${garden.id}\\b`, "u"));
  await expect(shell.chatChip(page, `Garden ${home.stamp}`)).toBeVisible();
  await expect(shell.chat(page).getByRole("button", { name: "Join", exact: true })).toHaveCount(0);
  await expect(gardenRow).not.toHaveAccessibleDescription(FADED);
  await expect(shell.chat(page).getByText("Ben Rossi started this room.", { exact: true })).toBeVisible();
  await expect(shell.chat(page).getByRole("button", { name: "Leave room", exact: true })).toBeVisible();
  expect(await knex("chat_people").where({ conversation_id: garden.id }).pluck("user_id").then((ids) => ids.map(String).sort()))
    .toEqual([home.owner, home.ben].sort());
  expect((await api.get("/chats/public")).chats).toEqual([]);

  // The private one, by its address: it isn't there for them, and the first chat opens instead.
  expectRefusal(`404 GET /api${home.path}/chats/${surprise.id}`);
  await page.goto(`${home.path}?chat=${surprise.id}`);
  await expect(page.getByText("That chat isn't there, or it's private.")).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(`[?&]chat=${surprise.id}\\b`, "u"));
  await expect(shell.chatChip(page, `Surprise ${home.stamp}`)).toHaveCount(0);
});

// What New room offers and says (Public chosen, each kind's line, the kind fixed once started, a Name and nothing else)
// and that it makes nothing without a name: tests/client/newChat.vitest.js. Here, what needs the page: its pictures,
// no field for people and bots, the refusal said under the field in the page, and Private picked by its words.
test("New room says under the field that a room needs a name, and Private is picked by its words", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  await everyoneChat(knex, home);
  await openShell(page, "", home.path);

  const newRoom = await openNewRoom(page);
  const kinds = newRoom.getByRole("radiogroup", { name: "Who can open it" });
  await expect(newRoom.getByRole("textbox", { name: "Add people and bots" })).toHaveCount(0);
  await shots(page, testInfo, "new-room");

  // A room needs a name: said under the field (the server refuses one without a name too, rooms.integration.test.js).
  await newRoom.getByRole("button", { name: "Create room", exact: true }).click();
  await expect(newRoom.getByRole("alert")).toHaveText("Give the room a name.");
  await expect(newRoom.getByRole("textbox", { name: "Name" })).toHaveAttribute("aria-invalid", "true");

  // Private picked by its label.
  await kinds.getByText("Private", { exact: true }).click();
  await expect(kinds.getByRole("radio", { name: /^Private/u })).toBeChecked();
  await expect(kinds.getByRole("radio", { name: /^Public/u })).not.toBeChecked();
});

test("a private room is made with its maker alone and its start line, and opens Invite at once, which fits a phone", async ({ page }) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  await everyoneChat(knex, home);
  await openShell(page, "", home.path);
  const newRoom = await openNewRoom(page);
  const kinds = newRoom.getByRole("radiogroup", { name: "Who can open it" });

  // Private, called Kitchen reno: made with its maker alone and its start line, then Invite opens by itself.
  await kinds.getByText("Private", { exact: true }).click();
  await newRoom.getByRole("textbox", { name: "Name" }).fill("Kitchen reno");
  const started = answered(page, "POST", `/api${home.path}/chats`);
  await newRoom.getByRole("button", { name: "Create room", exact: true }).click();
  const { chat } = await (await started).json();
  expect([chat.kind, chat.title, chat.people.map((person: { userId: string }) => String(person.userId)), chat.bots])
    .toEqual(["private", "Kitchen reno", [home.owner], []]);
  const row = await knex("conversations").where({ id: chat.id }).first();
  expect([row.kind, row.title, String(row.made_by)]).toEqual(["private", "Kitchen reno", home.owner]);
  await expect(newRoom).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${chat.id}\\b`, "u"));
  // Its start line. Unanchored: a regular expression is tried on the line's text as it stands, with the space before its
  // (absent) link, where the maker's name isn't words of its own.
  await expect(shell.chat(page).getByText(/ started this room\./u)).toBeVisible();

  // Invite: the home's people and bots not in it yet; Ben and Chef.
  const inviting = page.getByRole("dialog", { name: "Invite", exact: true });
  await expect(inviting.getByRole("heading", { name: "Invite", exact: true })).toBeVisible();
  await expect(inviting.getByText("Whoever you invite to “Kitchen reno” sees everything said here, from its start.")).toBeVisible();
  await invite(page, inviting, "People and bots", ["Ben Rossi", "Chef"]);
  await expect.poll(async () => (await knex("chat_people").where({ conversation_id: chat.id }).pluck("user_id")).map(String).sort())
    .toEqual([home.owner, home.ben].sort());
  await expect.poll(async () => (await knex("chat_bots").where({ conversation_id: chat.id }).pluck("bot_id")).map(String)).toEqual([home.chef]);
  // Its header says who is in it now, its row has the lock, and Invite stays in its header for its people.
  await expect(shell.chatChip(page, "Kitchen reno")).toContainText("Private · You, Ben and Chef");
  await expect(shell.chatRow(page, "Kitchen reno, private")).toBeVisible();
  await expect(shell.chat(page).getByRole("button", { name: "Invite", exact: true })).toBeVisible();

  // On a phone Invite fills the screen, and its picker stays one field high, never stretched to the screen's height:
  // the field's whole box, by Vuetify's class for it, as the field has no role of its own that holds its parts.
  await page.setViewportSize({ width: 390, height: 844 });
  await shell.chat(page).getByRole("button", { name: "Invite", exact: true }).click();
  await expect(inviting.getByRole("combobox", { name: "People and bots" })).toBeVisible();
  expect((await inviting.locator(".v-input").first().boundingBox())?.height).toBeLessThan(80);
  await inviting.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(inviting).toBeHidden();
});

test("a private room's header, composer and details say who can read it, its members' words under their names", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  await everyoneChat(knex, home);
  const chat = await seedChat(knex, { homeId: home.homeId, kind: "private", title: "Kitchen reno", people: [home.owner, home.ben], bots: [home.chef], madeBy: home.owner });
  await openShell(page, `?chat=${chat.id}`, home.path);

  // Its header and composer: Private, and who exactly can read it; its row has the lock; Invite stays in its header.
  await expect(shell.chatChip(page, "Kitchen reno")).toContainText("Private · You, Ben and Chef");
  await expect(shell.composer(page)).toHaveAttribute("placeholder", "Only you, Ben and Chef can read this");
  await expect(shell.chat(page).getByLabel(`Private: ${PRIVATE_LINE}`)).toBeVisible();
  await expect(shell.chatRow(page, "Kitchen reno, private")).toBeVisible();
  await expect(inviteButton(page)).toHaveAccessibleName("Invite");
  await expect(shell.chat(page).getByRole("note")).toHaveCount(0);

  // Said in it by Ben, the person and Chef: each other member's words under their name, the person's own unlabelled.
  // Each name heads its speaker's messages.
  await seedMessages(knex, { homeId: home.homeId, chatId: chat.id, rows: [
    { userId: home.ben, body: { text: "Shall we keep the old tiles?" } },
    { userId: home.owner, body: { text: "Only if they come off cleanly." } },
    { botId: home.chef, body: { text: "I can price new ones for you both by Friday." } }
  ] });
  await page.reload();
  await expect(shell.chat(page).getByText("I can price new ones for you both by Friday.")).toBeVisible();
  await expect(shell.chat(page).getByRole("heading", { level: 3 })).toHaveText(["Ben Rossi", "Chef"]);
  await shots(page, testInfo, "group-chat", async () => {
    await expect(shell.chatChip(page, "Kitchen reno")).toContainText("You, Ben and Chef · Private");
    // A private room names who can read it while the names fit (UX pass: the longer sentence was cut on a phone).
    await expect(shell.composer(page)).toHaveAttribute("placeholder", "Only you, Ben and Chef");
  });

  // Chat details: its name, Private and what that means, its people and bots, and Leave, Hide from sidebar and Delete.
  // A private chat isn't archived for everyone, so it has no Archive (plan 5.1): each person hides it for themselves.
  await shell.chatChip(page, "Kitchen reno").click();
  const details = shell.details(page, "Chat details");
  await expect(details.getByRole("heading", { name: "Kitchen reno" })).toBeVisible();
  await expect(details.getByText("Private", { exact: true })).toBeVisible();
  await expect(details.getByText(PRIVATE_LINE)).toBeVisible();
  await expectMembers(details, "People", [`${ME} (you)`, "Ben Rossi"]);
  await expect(details.getByRole("button", { name: "Take Ben Rossi out of this chat" })).toBeVisible();
  // Its one bot leads it: it uses the chat's computer and runs its routines (D-197).
  // Chef, seeded into the room and never woken there, is asleep.
  await expectMembers(details, "Bots", ["Chef · leads this chat · asleep"]);
  for (const action of ["Leave room", "Hide from sidebar", "Delete room"]) await expect(details.getByRole("button", { name: action, exact: true })).toBeVisible();
  await expect(details.getByRole("button", { name: "Archive", exact: true })).toHaveCount(0);
  const detailsAtPhone = async () => {
    if (!(await details.isVisible())) await shell.chat(page).getByRole("button", { name: "Chat details" }).click();
    await expect(details).toBeVisible();
  };
  await shots(page, testInfo, "chat-details-chat", detailsAtPhone);

  // Its other tabs: the file browser at the room's own folder, its crumb the current location, and its computer, run by
  // Chef.
  await details.getByRole("tab", { name: "Files", exact: true }).click();
  await expect(details.getByRole("navigation", { name: / folders$/u }).locator("[aria-current='location']")).toHaveText("This room");
  await shots(page, testInfo, "chat-details-files", detailsAtPhone);
  await details.getByRole("tab", { name: "Computer", exact: true }).click();
  await expect(details.getByRole("region", { name: "This chat's computer" }).getByText("Run by Chef", { exact: true })).toBeVisible();
  await expect(details.getByText("It belongs to this chat. Only the chat's members can watch it and use what's signed in on it.")).toBeVisible();
  await shots(page, testInfo, "chat-details-computers", detailsAtPhone);
});

test("Invite puts the home's people and bots into a public room its people are in; Invite a bot, for someone reading it from outside, never a person", async ({ page }) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  const plans = await seedChat(knex, { homeId: home.homeId, title: `Plans ${home.stamp}`, people: [home.owner], bots: [home.chef] });
  await openShell(page, `?chat=${plans.id}`, home.path);
  const title = `Plans ${home.stamp}`;

  // A public room says so once above its composer, and the composer says who reads it.
  const notice = shell.chat(page).getByRole("note");
  await expect(notice).toContainText(`This room is public. Everyone in ${home.name} can read this · Chef remembers it. Its bots remember what's said here in every chat they're in.`);
  await notice.getByRole("button", { name: "Got it" }).click();
  await expect(notice).toHaveCount(0);
  await expect(shell.composer(page)).toHaveAttribute("placeholder", `Everyone in ${home.name} can read this · Chef remembers it`);
  await expect(shell.chatChip(page, title)).toContainText("Public · You and Chef");
  // The home's bots as Invite reads them, Planner, its Calendar's (D-277), among them.
  await shell.expectRows(shell.section(page, "Bots"), ["Mercbot", "Chef", "Planner", "Shopper"]);

  // Invite, for its people (8ccf7bd): everyone in the home can open the room already, and whoever is invited joins it,
  // so it offers the home's people and bots not in it: Ben, then the bots by name: the main bot, the home's Builder
  // (D-169), Planner, and Shopper.
  await expect(inviteButton(page)).toHaveAccessibleName("Invite");
  await inviteButton(page).click();
  const inviting = page.getByRole("dialog", { name: "Invite", exact: true });
  await expect(inviting.getByText(`Everyone in the home can open “${title}” already. Whoever you invite joins it, so it's in their list; a bot answers here.`)).toBeVisible();
  await inviting.getByRole("combobox", { name: "People and bots" }).click();
  await expect(page.getByRole("option")).toHaveText([/Ben Rossi/u, /Mercbot/u, /Planner/u, /Shopper/u]);
  await invite(page, inviting, "People and bots", ["Shopper"]);
  await expect(shell.chatChip(page, title)).toContainText("Public · You, Chef and Shopper");

  // Its maker leaves it, so they read it from outside: Invite a bot, which offers bots only, never a person: Mercbot and
  // Planner, the ones not in it. Once they're in, every bot is.
  await shell.chat(page).getByRole("button", { name: "Leave room", exact: true }).click();
  await shell.question(page).getByRole("button", { name: "Leave", exact: true }).click();
  await expect(inviteButton(page)).toHaveAccessibleName("Invite a bot");
  await inviteButton(page).click();
  const fromOutside = page.getByRole("dialog", { name: "Invite a bot" });
  await expect(fromOutside.getByText(`Everyone in the home can open “${title}” already. A bot you invite answers here, and can be taken out again.`)).toBeVisible();
  await fromOutside.getByRole("combobox", { name: "Bots" }).click();
  await expect(page.getByRole("option")).toHaveText([/Mercbot/u, /Planner/u]);
  await invite(page, fromOutside, "Bots", ["Mercbot", "Planner"]);
  await inviteButton(page).click();
  await fromOutside.getByRole("combobox", { name: "Bots" }).click();
  await expect(page.getByText("Every bot is in this room already.")).toBeVisible();
  // Escape closes the field's menu, and the dialog stays until Cancel.
  await page.keyboard.press("Escape");
  await expect(page.getByText("Every bot is in this room already.")).toBeHidden();
  await expect(fromOutside).toBeVisible();
  await fromOutside.getByRole("button", { name: "Cancel" }).click();
  await expect(fromOutside).toBeHidden();

  expect(await knex("chat_people").where({ conversation_id: plans.id }).pluck("user_id").then((ids) => ids.map(String))).toEqual([]);
  const main = await knex("bots").where({ workspace_id: home.homeId, is_main: true }).first("id");
  const planner = await knex("bots").where({ workspace_id: home.homeId, library_template: "planner" }).first("id");
  expect(await knex("chat_bots").where({ conversation_id: plans.id }).orderBy("position").pluck("bot_id").then((ids) => ids.map(String)))
    .toEqual([home.chef, home.shopper, String(main.id), String(planner.id)]);
});

test("one click on Invite invites the people picked, while the field's list is still open", async ({ page }) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  const title = `Kitchen reno ${home.stamp}`;
  const room = await seedChat(knex, { homeId: home.homeId, kind: "private", title, people: [home.owner], bots: [home.chef], madeBy: home.owner });
  await openShell(page, `?chat=${room.id}`, home.path);

  // Ben picked, and the field's list open again on what's typed next, as it is while someone looks for more.
  await inviteButton(page).click();
  const inviting = page.getByRole("dialog", { name: "Invite", exact: true });
  const field = inviting.getByRole("combobox", { name: "People and bots" });
  await field.fill("Ben");
  await page.getByRole("option", { name: /Ben Rossi/u }).click();
  await expect(inviting.getByText("Ben Rossi", { exact: true })).toBeVisible();
  await field.pressSequentially("Sho");
  await expect(page.getByRole("option")).toHaveText([/Shopper/u]);
  // The list as a person sees it before they move to Invite: drawn in full, its opening animation over (on the menu's
  // box, by Vuetify's class for it).
  await page.locator(".v-autocomplete__content").evaluate((menu) => Promise.all(menu.getAnimations({ subtree: true }).map((run) => run.finished)));

  // One click on Invite, where a person clicks it: the middle of the button as it's drawn. (Playwright's own click on the
  // button waits until nothing covers it, which a person doesn't.)
  const box = await inviting.getByRole("button", { name: "Invite", exact: true }).boundingBox();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);

  // The dialog closes, Ben is in the room, and nothing else is: its header says so.
  await expect(inviting).toBeHidden();
  await expect.poll(async () => (await knex("chat_people").where({ conversation_id: room.id }).pluck("user_id")).map(String).sort())
    .toEqual([home.owner, home.ben].sort());
  expect((await knex("chat_bots").where({ conversation_id: room.id }).pluck("bot_id")).map(String)).toEqual([home.chef]);
  await expect(shell.chatChip(page, title)).toContainText("Private · You, Ben and Chef");
});

test("People and Bots list the home's other people and its bots; each opens the person's private chat with them, with their card", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  // Ben and Cara, and Ben's chat with Cara, which isn't the owner's.
  home = await homeWithBen(page, knex, { people: 2, bots: 2 }).then((made) => ({ ...made, shopper: made.bots[1] }));
  const everyone = await everyoneChat(knex, home);
  const benCara = await personChat(knex, home.homeId, home.ben, home.people[1]);
  await openShell(page, "", home.path);

  // People: Ben and Cara; Bots: the home's main bot first, its Builder (D-169), then Chef, Planner (its Calendar's,
  // D-277) and Shopper, by name. None of them has talked with the owner, and still each section shows every entry, with
  // none under "N more", as it has seven or fewer (4c94837). The person themselves isn't listed.
  const people = shell.section(page, "People");
  await shell.expectRows(people, ["Ben Rossi", "Cara Bianchi"]);
  const bots = shell.section(page, "Bots");
  await shell.expectRows(bots, ["Mercbot", "Chef", "Planner", "Shopper"]);
  for (const section of [people, bots]) await expect(section.getByRole("button", { name: /^\d+ more$/u })).toHaveCount(0);
  await expect(shell.section(page, "Bots").getByRole("button", { name: "Add bots", exact: true })).toBeVisible();
  await shots(page, testInfo, "people-and-bots", async () => {
    await shell.chat(page).getByRole("button", { name: "Your chats" }).click();
    await expect(shell.section(page, "Bots")).toBeVisible();
  });
  await openShell(page, "", home.path);

  // Chef's row: the person's direct chat with Chef, made the first time, Private, named after it, taking no one else.
  const direct = answered(page, "POST", `/api${home!.path}/bots/${home!.chef}/direct`);
  await (await sidebarEntry(page, "Bots", "Chef")).click();
  const { chat } = await (await direct).json();
  expect([chat.directBotId, chat.kind, chat.title]).toEqual([home.chef, "private", null]);
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${chat.id}\\b`, "u"));
  await expect(shell.chatChip(page, "Chef")).toContainText("Private · only you and Chef");
  await expect(shell.chatRow(page, "Chef")).toHaveAttribute("aria-current", "page");
  await expect(inviteButton(page), "a direct chat takes no one else").toHaveCount(0);

  // Its details are Chef's card: who made it, the chats you share, and its sections; no Message, as its chat is open.
  await shell.chatChip(page, "Chef").click();
  const chefCard = shell.details(page, "Chef's card");
  await expect(chefCard.getByText("Bot · made by you")).toBeVisible();
  await expect(chefCard.getByRole("tablist", { name: "Chef's sections" }).getByRole("tab")).toHaveText(["Details", "Files", "Library"]);
  await expect(chefCard.getByRole("button", { name: `${home.name}, Public` })).toBeVisible();
  await expect(chefCard.getByRole("button", { name: "Message Chef" })).toHaveCount(0);
  await shots(page, testInfo, "member-card", async () => {
    if (!(await shell.details(page, "Chef's card").isVisible())) await shell.chatChip(page, "Chef").click();
    await expect(shell.details(page, "Chef's card")).toBeVisible();
  });

  // Ben's row (plan 4.2): the private chat of just the two of them, made the first time, never his chat with Cara, with
  // his card.
  const personDirect = `/api${home.path}/people/${home.ben}/direct`;
  const madeWithBen = answered(page, "POST", personDirect);
  await (await sidebarEntry(page, "People", "Ben Rossi")).click();
  const { chat: withBen } = await (await madeWithBen).json();
  expect([withBen.kind, withBen.directBotId ?? null, String(withBen.directPerson?.userId), withBen.people.map((person: { userId: string }) => String(person.userId)).sort(), withBen.bots])
    .toEqual(["private", null, home.ben, [String(home.owner), String(home.ben)].sort(), []]);
  expect(String(withBen.id), "not Ben's chat with Cara").not.toBe(benCara);
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${withBen.id}\\b`, "u"));
  await expect(shell.chatChip(page, "Ben Rossi")).toContainText("Private · only you and Ben Rossi");
  await expect(inviteButton(page), "a chat between two people takes no one else").toHaveCount(0);
  await shell.chatChip(page, "Ben Rossi").click();
  const benCard = shell.details(page, "Ben Rossi's card");
  await expect(benCard.getByRole("heading", { name: "Ben Rossi" })).toBeVisible();
  await expect(benCard.getByText("Member", { exact: true })).toBeVisible();
  await expect(benCard.getByRole("button", { name: `${home.name}, Public` })).toBeVisible();

  // His card beside another chat has Message, which opens the same chat again: none is made.
  let madeAgain = 0;
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === personDirect) madeAgain += 1;
  });
  await page.goto(`${home.path}?chat=${everyone.id}&member=person:${home.ben}`);
  await shell.details(page, "Ben Rossi's card").getByRole("button", { name: "Message Ben Rossi" }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${withBen.id}\\b`, "u"));
  await shell.chatRow(page, "Ben Rossi").click();
  await expect(shell.chatRow(page, "Ben Rossi")).toHaveAttribute("aria-current", "page");
  // The owner's chats with Ben, the pair in either order.
  const pair = (one: string, other: string) => ({ workspace_id: home!.homeId, direct_user_id: one, direct_person_id: other });
  expect(await knex("conversations").where(pair(home.owner, home.ben)).orWhere(pair(home.ben, home.owner)).count({ count: "*" }).first(), "one chat of the two")
    .toEqual({ count: "1" });
  expect(madeAgain, "Message asks for the chat, which is there already; its row, once made, asks for nothing").toBe(1);
});

test("leaving a public room, asked first, leaves it faded and open, its row drawn once, and writing there brings you back", async ({ page }) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  const title = `Hello ${home.stamp}`;
  const hello = await seedChat(knex, { homeId: home.homeId, title, people: [home.owner, home.ben], madeBy: home.owner });
  // The public rooms are read as the shell opens and again once its news stream first connects (useChatEvents.js
  // catchUpAll, D-19), which can come after the shell shows: both are answered before the leave's reads are counted.
  const roomsPath = `/api${home.path}/chats/public`;
  let roomsAnswered = 0;
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === roomsPath) roomsAnswered += 1;
  });
  await openShell(page, `?chat=${hello.id}`, home.path);
  await expect.poll(() => roomsAnswered, "the shell's read of the public rooms and its first connection's").toBe(2);
  const details = shell.details(page, "Chat details");
  const row = shell.chatRow(page, title);

  // Leave, asked first: a public room stays in Rooms, faded, and still open, with its composer.
  await shell.chatChip(page, title).click();
  await details.getByRole("button", { name: "Leave room", exact: true }).click();
  const question = shell.question(page, `Leave “${title}”?`);
  await expect(question).toBeVisible();
  await expect(question.getByText("It's public, so it stays in Rooms, faded, and opening it again brings you back.", { exact: true })).toBeVisible();
  const left = answered(page, "POST", `/api${home!.path}/chats/${hello.id}/leave`);
  // Its row moves to the faded ones drawn once, never beside the row it was: the page moves that one room on the leave's
  // answer and the chat read again on its news, never reading the public rooms again (D-218), and every change to
  // the page meanwhile counts the sidebar's rows named after the room.
  const chatPath = `/api${home.path}/chats/${hello.id}`;
  const roomsReads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === roomsPath) roomsReads.push(request.url());
  });
  const held = (url: URL) => url.pathname === chatPath || url.pathname === `${chatPath}/leave`;
  await page.route(held, async (route) => route.fulfill({ response: await route.fetch() }));
  await shell.sidebar(page).evaluate((sidebar, name) => {
    const rows = () => [...sidebar.querySelectorAll("button")].filter((element) => element.getAttribute("aria-label") === name).length;
    const seen = window as unknown as { mbRowsSeen: number };
    seen.mbRowsSeen = rows();
    new MutationObserver(() => { seen.mbRowsSeen = Math.max(seen.mbRowsSeen, rows()); }).observe(document.body, { childList: true, subtree: true });
  }, title);
  await question.getByRole("button", { name: "Leave", exact: true }).click();
  expect((await left).status()).toBe(200);
  expect(await knex("chat_people").where({ conversation_id: hello.id }).pluck("user_id").then((ids) => ids.map(String))).toEqual([home.ben]);
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAccessibleDescription(FADED);
  await page.unroute(held);
  expect(await page.evaluate(() => (window as unknown as { mbRowsSeen: number }).mbRowsSeen), "the room's rows at any moment").toBe(1);
  expect(roomsReads, "the public rooms aren't read again on a chat's news").toEqual([]);
  await expect(shell.composer(page)).toBeVisible();
  await expect(shell.chat(page).getByRole("button", { name: "Join", exact: true })).toHaveCount(0);

  // Writing there brings them back.
  await shell.composer(page).fill("Back again.");
  await shell.composer(page).press("Enter");
  await expect(row).not.toHaveAccessibleDescription(FADED);
  await expect.poll(async () => (await knex("chat_people").where({ conversation_id: hello.id }).pluck("user_id")).map(String).sort())
    .toEqual([home.owner, home.ben].sort());
});

test("deleting the last room, asked first, takes it for everyone and leaves Rooms empty, with + New room", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  const title = `Hello ${home.stamp}`;
  const hello = await seedChat(knex, { homeId: home.homeId, title, people: [home.owner, home.ben], madeBy: home.owner });
  await openShell(page, `?chat=${hello.id}`, home.path);
  const row = shell.chatRow(page, title);

  // Delete, asked first: the room goes for everyone in it.
  await shell.chatChip(page, title).click();
  await shell.details(page, "Chat details").getByRole("button", { name: "Delete room", exact: true }).click();
  const question = shell.question(page, `Delete “${title}”?`);
  await expect(question).toBeVisible();
  await expect(question.getByText("This chat goes for everyone in it, with its whole history, its files and its computer. Its bots stay in the home. This can't be undone.", { exact: true })).toBeVisible();
  const deleted = answered(page, "DELETE", `/api${home!.path}/chats/${hello.id}`);
  await question.getByRole("button", { name: "Delete", exact: true }).click();
  expect((await deleted).ok()).toBe(true);
  expect(await knex("conversations").where({ id: hello.id }).first()).toBeUndefined();

  // Rooms is empty, with + New room at its foot, and the chat panel says where to start (D4). No reload: a person with
  // no chats at all is given their welcome chat when the page next opens (index.vue).
  await expect(row).toHaveCount(0);
  const rooms = shell.section(page, "Rooms");
  await expect(rooms.getByRole("button", { name: "+ New room", exact: true })).toBeVisible();
  const start = shell.chat(page);
  await expect(start.getByRole("heading", { name: "No chats yet" })).toBeVisible();
  await expect(start.getByText(`Start a room in ${home.name}, or open a person or a bot in the sidebar to talk with them.`, { exact: true })).toBeVisible();
  for (const action of ["New room", "Add bots"]) await expect(start.getByRole("button", { name: action, exact: true })).toBeVisible();
  // At a phone's width the sidebar is a closed drawer, so the chat panel's start is what shows.
  await shots(page, testInfo, "empty-list", async () => {
    await expect(start.getByRole("heading", { name: "No chats yet" })).toBeVisible();
  });

  // + New room: New room, Public to begin with.
  await rooms.getByRole("button", { name: "+ New room", exact: true }).click();
  const newRoom = page.getByRole("dialog", { name: "New room" });
  await expect(newRoom.getByRole("radio", { name: /^Public/u })).toBeChecked();
  await expect(newRoom.getByRole("textbox", { name: "Name" })).toHaveValue("");
});
