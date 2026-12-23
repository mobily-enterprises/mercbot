import type { Knex } from "knex";
import { cleanupAfterEach, connectTestDb, expect, homeWithShopper, openShell, seedChat, shell, shots, test, type Page } from "./harness";

// Bots together (D-115, D-129), on the Test Preview target, whose AI is the stand-in model (tools/standInModel.mjs): a
// bot a message doesn't call replies when the message is a question nobody has answered yet and passes otherwise, and in
// a discussion each bot makes one point in round 1, passes after, and one sums it up. In a home of each test's own with a
// second person, Ben Rossi (who never opens a page here), and two bots, Chef and Shopper:
// - Chat details shows "Bots join in when useful", a switch for the chat's maker (this chat is made with it off); on,
//   each bot reads every message in turn: a question nobody calls a bot for gets Chef's answer, and Shopper, reading it,
//   passes; chatter to Ben gets no answer, and a call to Chef after it gets Chef's.
// - Discuss with the bots, from the composer's +, puts a card in the chat that says what it may cost, and the question
//   leaves that chat's composer though the person opened another chat before the card came; Start runs round 1, the
//   card waits for One more round or Wrap up, and Wrap up has one bot sum it up and ends it; once each round is over, no
//   bot shows working on the page, without a reload.
// Screenshots light, dark and phone (390 by 844): the switch in Chat details, the chat with Chef joining in, and the
// discussion card proposed, waiting and ended. Each test deletes the home and the person it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/chats-together.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

type Home = Awaited<ReturnType<typeof homeWithShopper>>;

/** What each bot says in a discussion's first round, and its wrap-up, on the stand-in model (tools/standInModel.mjs). */
const POINT = "One placeholder point: this copy runs on a stand-in model, so a real discussion needs a real one.";
const SUMMED_UP = "To sum up: this copy runs on a stand-in model, so the bots agreed only on placeholders, and the question is still open.";

/** The chat's working line, while a bot works: its status named Working. */
const workingLine = (page: Page) => shell.chat(page).getByRole("status", { name: "Working", exact: true });

/** How many messages a bot wrote in a chat (its words, cards or files). */
const botMessages = async (knex: Knex, chatId: string, botId: string) =>
  Number((await knex("messages").where({ conversation_id: chatId, author_bot_id: botId }).whereNot({ kind: "event" }).count({ count: "*" }))[0].count);

/** `text` sent from the composer. */
async function say(page: Page, text: string) {
  await shell.composer(page).fill(text);
  await page.keyboard.press("Enter");
}

test("Chat details' switch lets bots join in when useful: one bot answers a question nobody called it for", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  const title = `Kitchen ${home.stamp}`;
  const chat = await seedChat(knex, { homeId: home.homeId, title, people: [home.owner, home.ben], bots: [home.chef, home.shopper], botsJoinIn: false });
  await openShell(page, `?chat=${chat.id}`, home.path);
  const openDetails = () => shell.chatChip(page, title).click();
  await openDetails();
  const details = shell.details(page, "Chat details");
  const joinIn = details.getByRole("switch", { name: "Bots join in when useful" });
  await expect(joinIn).not.toBeChecked();
  await expect(joinIn).toBeEnabled();
  // Off, a bot answers when called and listens for 30 minutes after (D-174).
  await expect(details.getByText("On: a bot may reply without being called. Off: only when called, then it listens for 30 minutes.")).toBeVisible();

  await joinIn.click();
  await expect(joinIn).toBeChecked();
  await expect.poll(async () => (await knex("conversations").where({ id: chat.id }).first()).bots_join_in).toBe(true);
  await shots(page, testInfo, "join-in-switch", async () => {
    if (!(await details.isVisible())) await openDetails();
    await expect(joinIn).toBeChecked();
  });
  await openShell(page, `?chat=${chat.id}`, home.path);

  // A question for nobody in particular: Chef, first, reads it and answers; Shopper reads Chef's answer and passes.
  const lastSaid = async () => String((await knex("messages").where({ conversation_id: chat.id, role: "user" }).orderBy("id", "desc").first())?.id);
  // Shopper's turn on the person's message `asked` is over once it has decided (its joining-in call is counted, D-129)
  // and its run is freed: whatever it said, if anything, is posted by then, so a count of none proves it passed.
  const shopperDone = async (asked: string) => {
    const decided = await knex("usage_events").where({ workspace_id: home!.homeId, bot_id: home!.shopper, purpose: "joining_in", turn_id: asked }).first();
    const running = await knex("agent_runs").where({ conversation_id: chat.chatBotIds.get(home!.shopper) }).first();
    return Boolean(decided) && !running;
  };
  await say(page, "Does anyone know when the hardware shop opens on Sundays?");
  await expect.poll(() => botMessages(knex, chat.id, home!.chef)).toBe(1);
  const asked = await lastSaid();
  await expect.poll(() => shopperDone(asked)).toBe(true);
  expect(await botMessages(knex, chat.id, home.shopper)).toBe(0);

  // Chatter to Ben: every bot reads it and passes, so it's left to the people (D-156: one that names no one would be
  // Chef's, which answered this person last); Chef, called after it, answers the call.
  await say(page, "Thanks Ben, see you there.");
  await expect.poll(lastSaid).not.toBe(asked);
  const chatter = await lastSaid();
  await say(page, "Chef, tell me which aisle has the paint.");
  await expect.poll(lastSaid).not.toBe(chatter);
  const call = await lastSaid();
  const answering = (id: string) => knex("messages").where({ conversation_id: chat.id, role: "bot" }).whereRaw("(body->>'answers')::bigint = ?", [id]);
  await expect.poll(async () => [...new Set((await answering(call)).map((message) => String(message.author_bot_id)))]).toEqual([String(home.chef)]);
  // Shopper decides on the chatter; the call names Chef, so Shopper has no decision to make on it, only a run to have ended.
  await expect.poll(() => shopperDone(chatter)).toBe(true);
  await expect.poll(async () => (await knex("agent_runs").where({ conversation_id: chat.chatBotIds.get(home!.shopper) }).first()) ?? null).toBeNull();
  expect(await answering(chatter), "no bot answered the chatter").toEqual([]);
  expect(await botMessages(knex, chat.id, home.shopper)).toBe(0);
  await shots(page, testInfo, "join-in-chat");
});

test("Discuss with the bots: a card says what it may cost, Start runs a round, and Wrap up has one bot sum it up", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithShopper(page, knex);
  const [kitchen, garden] = [`Kitchen ${home.stamp}`, `Garden ${home.stamp}`];
  const chat = await seedChat(knex, { homeId: home.homeId, title: kitchen, people: [home.owner], bots: [home.chef, home.shopper] });
  await seedChat(knex, { homeId: home.homeId, title: garden, people: [home.owner], bots: [home.chef] });
  await openShell(page, `?chat=${chat.id}`, home.path);

  // The question leaves Kitchen's composer once its card is there, though the person moved to Garden meanwhile: the
  // discussion's answer is held until Garden is open, and Kitchen opens again with nothing unsent in it.
  const asking = (url: URL) => url.pathname.endsWith(`/chats/${chat.id}/discussions`);
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(asking, async (route) => {
    await held;
    await route.continue();
  });
  const answered = page.waitForResponse((response) => response.request().method() === "POST" && asking(new URL(response.url())));
  await shell.composer(page).fill("Should we repaint the kitchen now, or wait until spring?");
  await shell.chat(page).getByRole("button", { name: "Add files and more" }).click();
  await page.getByRole("menu", { name: "Add files and more" }).getByRole("menuitem", { name: "Discuss with the bots", exact: true }).click();
  await shell.chatRow(page, garden).click();
  await expect(shell.chat(page).getByRole("textbox", { name: `Message ${garden}` })).toHaveValue("");
  answer();
  await answered;
  await page.unroute(asking);
  await shell.chatRow(page, kitchen).click();
  const card = shell.chat(page).getByRole("region", { name: "Discussion" });
  await expect(card).toBeVisible();
  await expect(shell.chat(page).getByRole("textbox", { name: `Message ${kitchen}` })).toHaveValue("");
  await expect(card).toContainText("Should we repaint the kitchen now, or wait until spring?");
  await expect(card).toContainText("Chef, Shopper · started by you");
  await expect(card.getByRole("radio", { name: "2 rounds" })).toHaveAttribute("aria-checked", "true");
  // Mercbot keeps no price list (D-272): what a discussion may cost isn't known, whatever its rounds, never a guess.
  await expect(card.getByText("What it may cost isn't known here.", { exact: true })).toBeVisible();
  await card.getByRole("radio", { name: "1 round" }).click();
  await expect(card.getByText("What it may cost isn't known here.", { exact: true }), "fewer rounds, still unknown").toBeVisible();
  await card.getByRole("radio", { name: "2 rounds" }).click();
  await shots(page, testInfo, "discuss-proposed", () => expect(card).toBeVisible());

  // Start: each bot makes its point, and the card waits for the person.
  await card.getByRole("button", { name: "Start" }).click();
  await expect(card.getByRole("button", { name: "Wrap up" })).toBeVisible();
  await expect(card.getByRole("button", { name: "One more round" })).toBeVisible();
  // The stand-in reports no cost (D-272): unknown, never $0.
  await expect(card.getByText("Round 1 of 2 done · Unknown so far", { exact: true })).toBeVisible();
  await expect(shell.chat(page).getByText(POINT, { exact: true })).toHaveCount(2);
  // The round over, no bot shows working, without a reload: the page read the chat again at the card's news.
  await expect(workingLine(page), "no working line once the round is done").toHaveCount(0);
  await shots(page, testInfo, "discuss-waiting", () => expect(card).toBeVisible());

  // Wrap up: Chef, the chat's first bot, sums it up, and it ends.
  await card.getByRole("button", { name: "Wrap up" }).click();
  await expect(card.getByText("Chef wrapped it up. What it cost isn't known.", { exact: true })).toBeVisible();
  await expect(card.getByRole("button")).toHaveCount(0);
  await expect(shell.chat(page).getByText(SUMMED_UP, { exact: true })).toBeVisible();
  await expect(workingLine(page), "no working line once it's wrapped up").toHaveCount(0);
  const [{ body }] = await knex("messages").where({ conversation_id: chat.id, kind: "discussion" });
  expect([body.status, body.ended, body.round, String(body.wrappedBy)]).toEqual(["ended", "wrapped", 1, home.chef]);
  await shots(page, testInfo, "discuss-ended", () => expect(card).toBeVisible());
});
