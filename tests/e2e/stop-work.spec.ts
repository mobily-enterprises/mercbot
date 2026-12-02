import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { connectTestDb, expect, homeWithBen, openShell, seedChat, seedMessage, test, type Page, keepShot } from "./harness";

// Stop on the working line (D-172), on the page: in a room where Chef works, the owner sees Stop only while Chef works
// for them, not while it works for Ben; it is a button reached from the keyboard and named for Chef, and pressing it
// asks Chef's run to stop (its stop mark, which the server running the reply reads at its next heartbeat). The run is
// its server's record as a running reply keeps it (agent_runs, its heartbeat fresh), and each "working" event goes out
// on the channel every server sends notices on, as the server running the reply sends it: no model and no computer.
// Screenshots, light and dark: the working line with Stop.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/stop-work.spec.ts
test.use({ apiGuard: true });

const CHANNEL = "mercbot_notices";

/** Where a screenshot goes: SHOTS_DIR when a run collects them, else the test's own output folder. */
const shotPath = (info: TestInfo, name: string) => (process.env.SHOTS_DIR ? path.join(process.env.SHOTS_DIR, name) : info.outputPath(name));

async function shots(page: Page, testInfo: TestInfo, name: string) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
    await keepShot(page, shotPath(testInfo, `${name}-${scheme}.png`), { animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

test("Stop shows on the working line only for the person the bot works for, from the keyboard, and asks its run to stop", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  try {
    const title = `Plants ${home.stamp}`;
    const chat = await seedChat(knex, { homeId: home.homeId, title, people: [home.owner, home.ben], bots: [home.chef] });
    await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, userId: home.ben, body: { text: "Chef, what does the plant group say?", authorName: "Ben Rossi" } });
    const seat = chat.chatBotIds.get(home.chef);
    // Chef's reply for Ben, under way.
    await knex("agent_runs").insert({
      conversation_id: seat,
      bot_id: home.chef,
      user_id: home.ben,
      stoppable: true,
      started_at: knex.fn.now(),
      heartbeat_at: knex.fn.now(),
      doing: "Reading the group…",
      doing_at: knex.fn.now()
    });
    const status = page.locator(".mb-status__text");
    const stop = page.getByRole("button", { name: "Stop Chef" });

    await openShell(page, `?chat=${chat.id}`, home.path);
    await expect(status).toHaveText("Reading the group…");
    await expect(stop, "Chef works for Ben: the owner has no Stop").toHaveCount(0);

    // Chef's reply for Ben ends, and its reply for the owner starts: the page hears it as the server tells it.
    await knex("agent_runs").where({ conversation_id: seat }).update({ user_id: home.owner, doing: "Writing the reply…", doing_at: knex.fn.now(), heartbeat_at: knex.fn.now() });
    const event = { type: "working", chatId: chat.id, botId: home.chef, forUserId: home.owner, working: true, status: "Writing the reply…", at: new Date().toISOString() };
    // Its events start once its connection is open, which the page doesn't show: the step is told until it arrives.
    await expect.poll(async () => {
      await knex.raw("select pg_notify(?, ?)", [CHANNEL, JSON.stringify({ topic: "bots", key: home.owner, event })]);
      return stop.count();
    }).toBe(1);
    await expect(status).toHaveText("Writing the reply…");
    await shots(page, testInfo, "stop-on-working-line");

    // From the keyboard: Stop takes focus, and Enter presses it.
    await stop.focus();
    await expect(stop).toBeFocused();
    const asked = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith(`/chats/${chat.id}/stop`));
    await page.keyboard.press("Enter");
    const answer = await asked;
    expect([answer.status(), await answer.json()]).toEqual([200, { stopped: 1 }]);
    const run = await knex("agent_runs").where({ conversation_id: seat }).first("stop_asked_at");
    expect(run?.stop_asked_at, "the run's stop is asked, for its server to read").not.toBeNull();

    // Its server ends the run: the line and its Stop go.
    await knex("agent_runs").where({ conversation_id: seat }).del();
    await knex.raw("select pg_notify(?, ?)", [CHANNEL, JSON.stringify({ topic: "bots", key: home.owner, event: { type: "working", chatId: chat.id, botId: home.chef, forUserId: home.owner, working: false } })]);
    await expect(status).toHaveCount(0);
    await expect(stop).toHaveCount(0);
  } finally {
    await home.remove();
    await knex.destroy();
  }
});
