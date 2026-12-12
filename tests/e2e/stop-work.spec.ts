import type { Knex } from "knex";
import { cleanupAfterEach, connectTestDb, expect, homeWithBen, lightAndDarkShots, openShell, seedChat, seedMessage, shell, test, type Page } from "./harness";

// Stop on the working line (D-172), on the page: in a room where Chef works, the owner sees Stop only while Chef works
// for them, not while it works for Ben; and Stop is a button reached from the keyboard and named for Chef, and pressing it
// asks Chef's run to stop (its stop mark, which the server running the reply reads at its next heartbeat). The run is
// its server's record as a running reply keeps it (agent_runs, its heartbeat fresh), and each "working" event goes out
// on the channel every server sends notices on, as the server running the reply sends it: no model and no computer.
// That the line follows each step as it changes is working-steps.spec.ts's.
// Screenshots, light and dark: the working line with Stop.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/stop-work.spec.ts
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

const CHANNEL = "mercbot_notices";

type Home = Awaited<ReturnType<typeof homeWithBen>>;

/** A room of the owner's, Ben and Chef, where Chef's reply for `forUser` is under way at `doing`: its seat. */
async function chefWorking(knex: Knex, home: Home, forUser: string, doing: string) {
  const chat = await seedChat(knex, { homeId: home.homeId, title: `Plants ${home.stamp}`, people: [home.owner, home.ben], bots: [home.chef] });
  await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, userId: home.ben, body: { text: "Chef, what does the plant group say?", authorName: "Ben Rossi" } });
  const seat = chat.chatBotIds.get(home.chef);
  await knex("agent_runs").insert({
    conversation_id: seat,
    bot_id: home.chef,
    user_id: forUser,
    stoppable: true,
    started_at: knex.fn.now(),
    heartbeat_at: knex.fn.now(),
    doing,
    doing_at: knex.fn.now()
  });
  return { chatId: chat.id, seat };
}

/** The open chat's working line, found as a screen reader finds it (MercbotStatusLine.vue: role status). */
const workingLine = (page: Page) => shell.chat(page).getByRole("status");

test("Stop shows on the working line only for the person the bot works for", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  cleanup.after(async () => {
    await home.remove();
    await knex.destroy();
  });
  // Chef's reply for Ben, under way.
  const { chatId, seat } = await chefWorking(knex, home, home.ben, "Reading the group…");
  const status = workingLine(page);
  const stop = page.getByRole("button", { name: "Stop Chef" });

  await openShell(page, `?chat=${chatId}`, home.path);
  await expect(status).toHaveText("Reading the group…");
  await expect(stop, "Chef works for Ben: the owner has no Stop").toHaveCount(0);

  // Chef's reply for Ben ends, and its reply for the owner starts: the page hears it as the server tells it.
  await knex("agent_runs").where({ conversation_id: seat }).update({ user_id: home.owner, doing: "Writing the reply…", doing_at: knex.fn.now(), heartbeat_at: knex.fn.now() });
  const event = { type: "working", chatId, botId: home.chef, forUserId: home.owner, working: true, status: "Writing the reply…", at: new Date().toISOString() };
  // Its events start once its connection is open, which the page doesn't show: the step is told until it arrives.
  await expect.poll(async () => {
    await knex.raw("select pg_notify(?, ?)", [CHANNEL, JSON.stringify({ topic: "bots", key: home.owner, event })]);
    return stop.count();
  }).toBe(1);
  await expect(status).toHaveText("Writing the reply…");
  await lightAndDarkShots(page, testInfo, "stop-on-working-line");

  // Its server ends the run: the line and its Stop go.
  await knex("agent_runs").where({ conversation_id: seat }).del();
  await knex.raw("select pg_notify(?, ?)", [CHANNEL, JSON.stringify({ topic: "bots", key: home.owner, event: { type: "working", chatId, botId: home.chef, forUserId: home.owner, working: false } })]);
  await expect(status).toHaveCount(0);
  await expect(stop).toHaveCount(0);
});

test("Stop is reached from the keyboard, and Enter on it asks the bot's run to stop", async ({ page }) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  cleanup.after(async () => {
    await home.remove();
    await knex.destroy();
  });
  // Chef's reply for the owner, under way as the room opens.
  const { chatId, seat } = await chefWorking(knex, home, home.owner, "Writing the reply…");
  const stop = page.getByRole("button", { name: "Stop Chef" });
  await openShell(page, `?chat=${chatId}`, home.path);
  await expect(workingLine(page)).toHaveText("Writing the reply…");
  await expect(stop).toHaveText("Stop");

  // From the keyboard: Stop takes focus, and Enter presses it.
  await stop.focus();
  await expect(stop).toBeFocused();
  const asked = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith(`/chats/${chatId}/stop`));
  await page.keyboard.press("Enter");
  const answer = await asked;
  expect([answer.status(), await answer.json()]).toEqual([200, { stopped: 1 }]);
  const run = await knex("agent_runs").where({ conversation_id: seat }).first("stop_asked_at");
  expect(run?.stop_asked_at, "the run's stop is asked, for its server to read").toBeInstanceOf(Date);
});
