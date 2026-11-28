import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { connectTestDb, expect, homeWithBen, openShell, seedChat, seedMessage, shell, test, type Page } from "./harness";

// R9 on the page: a bot working in a room shows the step its run is on (stepLine.js) on the status line of everyone in
// the room, here the owner, who didn't ask: opened a minute into the run, the room reads the step with the chat (its
// bots' `working`), and the line follows the step as it changes (the "working" event every page of every person of the
// room hears), until the bot stops. The run is its server's record as a running reply keeps it (agent_runs: its step
// and when the line started saying it, its heartbeat fresh), and each step's event goes out on the channel every
// server sends notices on, as the server running the reply sends it: no model and no computer.
// Screenshots, light and dark: the room opened mid-run, and after the step changed.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/working-steps.spec.ts
test.use({ apiGuard: true });

const CHANNEL = "mercbot_notices";

/** Where a screenshot goes: SHOTS_DIR when a run collects them, else the test's own output folder. */
const shotPath = (info: TestInfo, name: string) => (process.env.SHOTS_DIR ? path.join(process.env.SHOTS_DIR, name) : info.outputPath(name));

async function shots(page: Page, testInfo: TestInfo, name: string) {
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
    await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
    await page.screenshot({ path: shotPath(testInfo, `${name}-${scheme}.png`), animations: "disabled" });
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
}

test("a room opened while its bot works shows the step it's on to someone who didn't ask, and each next step as it changes", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  try {
    const title = `Festival ${home.stamp}`;
    const chat = await seedChat(knex, { homeId: home.homeId, title, people: [home.owner, home.ben], bots: [home.chef] });
    await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, userId: home.ben, body: { text: "Chef, what does the festival group on Facebook say?", authorName: "Ben Rossi" } });
    const seat = chat.chatBotIds.get(home.chef);
    // Chef's reply for Ben, a minute in, still waiting for the page to open.
    await knex("agent_runs").insert({
      conversation_id: seat,
      bot_id: home.chef,
      user_id: home.ben,
      started_at: knex.fn.now(),
      heartbeat_at: knex.fn.now(),
      doing: "Still waiting for facebook.com to open (1 min)…",
      doing_at: knex.fn.now()
    });
    const status = page.locator(".mb-status__text");

    await openShell(page, `?chat=${chat.id}`, home.path);
    await expect(status).toHaveText("Still waiting for facebook.com to open (1 min)…");
    await shots(page, testInfo, "working-step-opened-mid-run");

    // The page opened, read the room and listens: the next step reaches it as the server tells it.
    const step = async (words: string | null) => {
      const at = new Date().toISOString();
      const run = knex("agent_runs").where({ conversation_id: seat });
      await (words ? run.update({ doing: words, doing_at: at, heartbeat_at: knex.fn.now() }) : run.del());
      const event = { type: "working", chatId: chat.id, botId: home.chef, working: Boolean(words), ...(words ? { status: words, at } : {}) };
      await knex.raw("select pg_notify(?, ?)", [CHANNEL, JSON.stringify({ topic: "bots", key: home.owner, event })]);
    };
    // Its events start once its connection is open, which the page doesn't show: the step is told until it arrives.
    await expect.poll(async () => {
      await step("Reading the page…");
      return status.textContent();
    }).toBe("Reading the page…");
    await shots(page, testInfo, "working-step-changed");
    await step("Writing the reply…");
    await expect(status).toHaveText("Writing the reply…");
    await step(null);
    await expect(status).toHaveCount(0);
  } finally {
    await home.remove();
    await knex.destroy();
  }
});
