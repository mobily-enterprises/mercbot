import type { Knex } from "knex";
import { addedNote, answered, connectTestDb, expect, homeApi, newHome, noApps, openShell, removeHome, shell, shots, sidebarEntry, skipPause, test, type Page } from "./harness";

// A person's first visit to a new home (plan 4.1, D4, D-109, D-112), on the Test Preview target, in a home of the test's
// own. Their welcome chat is made at once, and opens: their direct chat with the home's main bot, Mercbot, made with it,
// Private; and with it the home's everyone chat, its default room (D-294), named after the home, the person and Mercbot
// in it, the first row under Rooms; nothing else is in the list. Mercbot greets them, asks to be named and is renamed,
// asks how the home's bots should sound (the home's tone, D-276: Neutral is kept and said back), then asks what the home
// is for: Show me ready-made sets opens Add bots on its sets, and Small shop's three bots ticked join the home, introduced
// in the welcome chat, with no chats of their own; then it goes on to how it works, asking nothing about the home's people.
// Planner, the bot of the sample Calendar every new home gets at its first open (D-277), is there from the start, unannounced,
// and the welcome chat still asks what the home is for.
// The sidebar's Bots lists the main bot, then the others, all shown as a section of seven or fewer is, and People isn't there
// (the person is the home's only one); a bot's row there opens the person's direct chat with it, Private. Each
// test deletes the home it makes. Screenshots light, dark and phone of the welcome, Mercbot asking to be named, are the
// output.
// Not covered here: the intro slides of a person's very first home, as the Test Preview's one person has a home already
// (D-81: a copy of one's own has one person, so no new person signs in); this home skips them, as a second home does.
// The welcome chat's steps come at the pace a person reads them (chatsApi.js's ONBOARDING_TIMING, about 11 seconds in
// all); the test skips each pause on the page's clock (skipPause) instead of waiting it out.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/chats-first-run.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

/** The names the welcome offers its main bot two of (onboarding.js NAME_IDEAS). */
const NAME_IDEAS = ["Juno", "Milo", "Iris", "Otto", "Nova", "Remy", "Ada", "Tansy", "Wren", "Theo"];

/** The choice card asking `question`, a region named by it, and its option buttons. */
function card(page: Page, question: string) {
  const found = shell.chat(page).getByRole("region", { name: question, exact: true });
  return { card: found, options: found.getByRole("button") };
}

/** A home of the test's own, made as New home makes it, with no chats and no bots; `remove` deletes it and all in it. */
async function lakesideHome(page: Page, knex: Knex) {
  const { slug } = await newHome(page, `Lakeside ${Date.now().toString(36)}`);
  const home = await knex("workspaces").where({ slug }).first();
  const homeId = String(home.id);
  const remove = () => removeHome(knex, homeId, { page });
  return { slug, path: `/w/${slug}`, homeId, name: String(home.name), owner: String(home.owner_user_id), remove };
}

test("a person's first visit to a new home is welcomed in its welcome chat, step by step, through to the apps tour", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Awaited<ReturnType<typeof lakesideHome>> | null = null;
  // Someone who has met Mercbot in another home gets a short welcome (D-238): the person meets it here for the first
  // time, so their welcome chats in other homes are put back before their greeting while the test runs. A welcome chat
  // counts as a meeting once its greeting is written, its naming card answered or not (D-241), so back to its start: one
  // put at its naming card would still count, as one an earlier test of the run took past its start does.
  let met: Array<{ id: string, onboarding_step: string | null }> = [];
  // The person's apps tour as the test found it (the fixtures mark it seen), put back exactly after it.
  let tours: Array<Record<string, unknown>> = [];
  try {
    home = await lakesideHome(page, knex);
    met = await knex("conversations as c").join("bots as b", "b.id", "c.direct_bot_id")
      .where({ "c.direct_user_id": home.owner, "b.is_main": true }).whereNot("c.workspace_id", home.homeId)
      .select("c.id", "c.onboarding_step");
    await knex("conversations").whereIn("id", met.map((chat) => chat.id)).update({ onboarding_step: "start" });
    // And they haven't seen the apps tour (D-278), which the browser fixtures mark seen for everyone: it starts once this
    // welcome has said all it says.
    tours = await knex("person_tours").where({ user_id: home.owner });
    await knex("person_tours").where({ user_id: home.owner }).del();
    // The welcome calls the person by the first word of their name (onboarding.js): the fixtures' person is Robin Ashby
    // (tests/support/fixtures.mjs).
    const firstName = "Robin";
    const api = await homeApi(page, home.path);
    await page.clock.install();

    // The first visit makes the welcome chat, the person's direct chat with Mercbot, made with it, and the home's everyone
    // chat; the welcome chat opens.
    const welcomed = answered(page, "POST", new RegExp(`^/api${home.path}/chats/welcome$`, "u"));
    // The home's first read of its apps adds its starter apps, the sample Calendar with its bot Planner among them (D-277).
    const appsListed = answered(page, "GET", new RegExp(`^/api${home.path}/apps$`, "u"));
    await openShell(page, "", home.path);
    const { chat: welcome } = await (await welcomed).json();
    await appsListed;
    expect([welcome.kind, welcome.onboardingStep, welcome.title, welcome.people.map((person: { userId: string }) => String(person.userId))])
      .toEqual(["private", "start", null, [home.owner]]);
    const made = await knex("bots").where({ workspace_id: home.homeId }).orderBy("name").select("id", "name", "is_main");
    expect(made.map((bot) => [bot.name, bot.is_main])).toEqual([["Mercbot", true], ["Planner", false]]);
    const mainId = String(made[0].id);
    expect(welcome.directBotId).toBe(mainId);
    const [everyone] = await knex("conversations").where({ workspace_id: home.homeId, everyone: true });
    expect([everyone.kind, everyone.title, String(everyone.made_by)]).toEqual(["public", home.name, home.owner]);
    expect((await knex("chat_people").where({ conversation_id: everyone.id }).pluck("user_id")).map(String)).toEqual([home.owner]);
    expect((await knex("chat_bots").where({ conversation_id: everyone.id }).pluck("bot_id")).map(String)).toEqual([mainId]);
    const listed = async () => (await api.get("/chats?hidden=1")).chats.map((chat: { id: string }) => String(chat.id)).sort();
    const both = [String(welcome.id), String(everyone.id)].sort();
    expect(await listed()).toEqual(both);
    expect((await api.get("/chats?archived=only")).chats, "and no archived chat").toEqual([]);
    const rooms = shell.section(page, "Rooms").getByRole("listitem").getByRole("button");
    await expect(rooms).toHaveCount(1);
    await expect(rooms.first()).toHaveAccessibleName(home.name);
    await expect(rooms.first(), "its pin mark, heard at the end of its description").toHaveAccessibleDescription(/ Pinned$/u);
    await expect(rooms.first().getByLabel("Pinned", { exact: true })).toBeVisible();
    await expect(shell.chatRow(page, "Mercbot")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]chat=${welcome.id}\\b`, "u"));
    await expect(shell.chat(page)).toHaveAttribute("aria-label", "Mercbot");

    // After its pause (start, 6 s), Mercbot greets the person and asks to be named: two names to pick from, or Mercbot.
    const greeting = shell.chat(page).getByText(`Good to have you here, ${firstName}. From now on I'll be looking after things for you, at work and at home.`, { exact: true });
    await skipPause(page, 6000, () => expect(greeting).toBeVisible({ timeout: 1_000 }));
    const naming = card(page, "First things first: pick a name for me. You're free to rename me any time.");
    await expect(naming.options).toHaveCount(3);
    await expect(naming.options.last()).toHaveText(/Mercbot$/u);
    // Two different names of the ten it picks from at random (onboarding.js NAME_IDEAS), then its own: each option's words
    // after its letter.
    const offered = (await naming.options.allTextContents()).map((words) => words.trim().replace(/^[A-F]\s*/u, ""));
    expect([offered.length, new Set(offered.slice(0, 2)).size, offered.slice(0, 2).every((idea) => NAME_IDEAS.includes(idea)), offered[2]])
      .toEqual([3, 2, true, "Mercbot"]);
    const [name] = offered;
    await shots(page, testInfo, "first-run-welcome", () => expect(naming.options.last()).toBeVisible());
    await naming.options.first().click();

    // It takes the name (confirm, 3 s), is renamed everywhere (rename, 5 s), and asks how the home's bots should sound.
    const taken = shell.chat(page).getByText(`${name} it is. Nice to meet you properly, ${firstName}!`, { exact: true });
    await skipPause(page, 3000, () => expect(taken).toBeVisible({ timeout: 1_000 }));
    const renamed = shell.chat(page).getByText(`Renamed to ${name}`, { exact: true });
    await skipPause(page, 5000, () => expect(renamed).toBeVisible({ timeout: 1_000 }));
    await expect(shell.chatRow(page, name)).toBeVisible();
    expect((await knex("bots").where({ id: mainId }).first()).name).toBe(name);
    // The home's tone, asked with the rename itself (onboarding.js's rename step): its five levels, Neutral if unsure.
    const tone = card(page, "How should the bots in this home sound in chats?");
    await expect(tone.options).toHaveText([/^A\s*Serious$/u, /^B\s*Serious but balanced$/u, /^C\s*Neutral$/u, /^D\s*Slightly playful$/u, /^E\s*Very playful$/u]);
    await expect(tone.card.getByText("Neutral if you're not sure. You can change it, and each bot's own, any time.", { exact: true })).toBeVisible();
    const toneSaid = shell.chat(page).getByText("Neutral it is. Chats inside apps stay calm: never more playful than Neutral.", { exact: true });
    await tone.options.filter({ hasText: /Neutral$/u }).click();
    // Said back after its pause (tone-set, 1.5 s), and kept as the home's.
    await skipPause(page, 1500, () => expect(toneSaid).toBeVisible({ timeout: 1_000 }));
    expect(await api.get("/home-tone")).toEqual({ tone: "neutral", canChange: true });

    // Then what the home is for, with the tone's line.
    const homeFor = card(page, "What's this home for? I can suggest a few bots to help with it.");
    await expect(homeFor.options).toHaveText([/Describe what I need$/u, /Show me ready-made sets$/u, /Not now$/u]);
    await expect(homeFor.card.getByText("You see them before anything is added, or just type to skip.", { exact: true })).toBeVisible();

    // Show me ready-made sets: Add bots on its sets, where nothing is added until Add.
    await homeFor.options.filter({ hasText: "Show me ready-made sets" }).click();
    const dialog = page.getByRole("dialog", { name: "Add bots" });
    await expect(dialog.getByRole("heading", { name: "A ready-made set" })).toBeVisible();
    expect(await knex("bots").where({ workspace_id: home.homeId }).count({ count: "*" }).first()).toEqual({ count: "2" });
    const appsRead = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/apps-templates"));
    await dialog.getByRole("button", { name: /^Small shop/u }).click();
    await appsRead;
    await dialog.getByRole("checkbox", { name: "Add Kindly" }).uncheck();
    await dialog.getByRole("checkbox", { name: "Add Rapport" }).uncheck();
    await noApps(dialog);
    const teamAdded = answered(page, "POST", /\/teams\/shop$/u);
    await dialog.getByRole("button", { name: "Add 3 bots" }).click();
    const added = await (await teamAdded).json();
    expect([added.added.length, added.skipped, String(added.chatId)]).toEqual([3, [], String(welcome.id)]);
    await expect(dialog).toBeHidden();
    await expect(page.getByText(addedNote(added))).toBeVisible();

    // The welcome chat introduces them, a [Message] for each, and they make no chats of their own.
    await expect(shell.chat(page).getByText("Your home's new bots are here: Restock, Chorus and Docket. Start a chat with one of them whenever you like."))
      .toBeVisible();
    const team = shell.chat(page).getByRole("button", { name: /^Message /u });
    expect(await team.evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label")))).toEqual(["Message Restock", "Message Chorus", "Message Docket"]);
    expect(await listed()).toEqual(both);
    expect((await api.get("/chats?archived=only")).chats, "and no archived chat").toEqual([]);

    // Then, after its pause (about, 1.5 s), how it works: nothing is asked about the home's people, whose everyone chat is
    // there from the start.
    await skipPause(page, 1500, () => expect(shell.chat(page).getByText("A bit about how I work:")).toBeVisible({ timeout: 1_000 }));
    await expect(card(page, "Will anyone else use this home?").card).toHaveCount(0);

    // Once the welcome has said all it says (connect, 2.5 s, then settle, 2.5 s), the apps tour starts on its first card
    // (D-278), which the person skips here (apps-tour.spec.ts walks it): it's seen.
    const tour = page.getByRole("dialog", { name: "What an app is", exact: true });
    await skipPause(page, 2500, () => expect(tour).toBeVisible({ timeout: 1_000 }));
    await expect(tour)
      .toHaveAccessibleDescription("An app is a small program in your home, like Calendar. You open it to see and change things, and your bots can use it for you.");
    const tourSeen = answered(page, "POST", "/api/tours/apps/seen");
    await tour.getByRole("button", { name: "Skip tour" }).click();
    expect(await (await tourSeen).json()).toEqual({ show: null });
    await expect(tour).toHaveCount(0);
  } finally {
    if (home) {
      await knex("person_tours").where({ user_id: home.owner }).del();
      if (tours.length) await knex("person_tours").insert(tours);
    }
    await home?.remove();
    for (const chat of met) await knex("conversations").where({ id: chat.id }).update({ onboarding_step: chat.onboarding_step });
    await knex.destroy();
  }
});

test("Bots lists a new home's main bot, then its others, all shown, and a bot's row opens the person's direct chat with it, Private", async ({ page }) => {
  const knex = connectTestDb();
  let home: Awaited<ReturnType<typeof lakesideHome>> | null = null;
  try {
    home = await lakesideHome(page, knex);
    // Three bots of the person's, as a ready-made set adds them, before the home's first open makes its main bot Mercbot
    // and its sample Calendar's Planner.
    for (const name of ["Restock", "Chorus", "Docket"]) {
      await knex("bots").insert({ made_by: home.owner, workspace_id: home.homeId, name, color: "#1E86FC", library_template: "general" });
    }
    await openShell(page, "", home.path);
    const name = "Mercbot";

    // Bots: the main bot, then the three by name, with no chat with them yet and none under "N more", as a section of
    // seven or fewer shows every entry (4c94837); no People, as the person is the home's only one.
    await expect(shell.section(page, "People")).toHaveCount(0);
    const bots = shell.section(page, "Bots");
    await shell.expectRows(bots, [name, "Chorus", "Docket", "Planner", "Restock"]);
    await expect(bots.getByRole("button", { name: /^\d+ more$/u })).toHaveCount(0);

    // Restock's row: the person's direct chat with it, made now, Private, open and listed.
    const restock = String((await knex("bots").where({ workspace_id: home.homeId, name: "Restock" }).first()).id);
    const direct = answered(page, "POST", new RegExp(`^/api${home.path}/bots/${restock}/direct$`, "u"));
    await (await sidebarEntry(page, "Bots", "Restock")).click();
    const { chat } = await (await direct).json();
    expect([String(chat.directBotId), chat.kind, chat.people.map((person: { userId: string }) => String(person.userId))])
      .toEqual([restock, "private", [home.owner]]);
    await expect(page).toHaveURL(new RegExp(`[?&]chat=${chat.id}\\b`, "u"));
    await expect(shell.chat(page)).toHaveAttribute("aria-label", "Restock");
    await expect(shell.chatRow(page, "Restock")).toHaveAttribute("aria-current", "page");
    const row = await knex("conversations").where({ id: chat.id }).first();
    expect([String(row.direct_bot_id), String(row.direct_user_id)]).toEqual([restock, home.owner]);
  } finally {
    await home?.remove();
    await knex.destroy();
  }
});
