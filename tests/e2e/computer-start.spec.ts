import { connectTestDb, expect, HOME, homeApi, openShell, seedChat, shell, test, type Page } from "./harness";

// A chat's computer starting (D-280; the owner, 7 Dec 2026: "This screen is VERY static, it looks broken. And it's
// taking a while — we need a specific message if it's a cold start"), on the Test Preview, at 1280 and 390 px. A start
// is held at a phase as another server would hold it: its rows (chat_computers waking, computer_starts under way on the
// live server, so the stand-in computers refuse a second start, as a real server does) and the notice each change sends
// (PostgreSQL's notifications, as servers send them). The live view shows the phase, step and time since the start
// began, that it's starting from cold with no number while fewer than 5 cold starts are measured, then about how long
// once they are, and its one moving part; past that time, that it's taking longer than usual, with Retry and Report a
// problem (which opens the help); a failure in the server's own words with Retry, which is taken once and starts the
// computer again. The page's clock is the test's own (page.clock), moved past the expected time, never waited out.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/computer-start.spec.ts

const FAILED = "The bot's browser didn't answer (its control extension).";

/** What the page's notices say once a computer's rows change: the notice its server sends (notices.js). */
const told = (knex: ReturnType<typeof connectTestDb>, chatId: string) =>
  knex.raw("select pg_notify('mercbot_notices', ?)", [JSON.stringify({ topic: "computer", key: chatId, event: {} })]);

/** The words the live view's waiting panel shows, title to note. */
const panel = (page: Page) => page.getByRole("dialog", { name: "This chat's computer" }).locator(".mb-vnc__waiting");

for (const width of [1280, 390]) {
  test(`at ${width} px, a computer starting from cold shows its phase and time, its expected time once measured, that it's late with Retry and Report a problem, and a failure with Retry taken once`, async ({ page, context }) => {
    test.setTimeout(120000);
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const knex = connectTestDb();
    let chatId = "";
    let otherId = "";
    try {
      const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
      const homeId = String(home.id);
      const me = String(home.owner_user_id);
      const otto = String((await knex("bots").where({ workspace_id: homeId, name: "Otto" }).first()).id);
      const title = `Cold start ${width} ${Date.now().toString(36)}`;
      chatId = (await seedChat(knex, { homeId, title, people: [me], bots: [otto], madeBy: me })).id;
      // Another chat, whose computer's starts are the measured ones: across all computers, as on any server.
      otherId = (await seedChat(knex, { homeId, title: `${title} measured`, people: [me], bots: [otto], madeBy: me })).id;
      // The measurements start empty: no cold start has been measured in this database but the ones this test adds.
      await knex("computer_starts").where({ cold: true }).del();
      const { id: serverId } = (await knex.raw("select id from mercbot_servers where seen_at > now() - interval '45 seconds' order by seen_at desc limit 1")).rows[0];
      await knex("chat_computers").insert({ conversation_id: chatId, workspace_id: homeId, server_id: serverId, state: "waking" });
      const [{ id: startId }] = await knex("computer_starts").insert({
        conversation_id: chatId, workspace_id: homeId, server_id: serverId, cold: true, phase: "desktop",
        phases: JSON.stringify([{ phase: "waking", ms: 0 }, { phase: "sandbox", ms: 9000 }, { phase: "desktop", ms: 30000 }]),
        started_at: knex.raw("now() - interval '40 seconds'")
      }).returning("id");

      await page.clock.install();
      await openShell(page, `?chat=${chatId}`);
      await shell.chat(page).getByRole("button", { name: `${title} details`, exact: true }).click();
      const details = shell.details(page, "Chat details");
      await details.getByRole("tab", { name: "Computer", exact: true }).click();
      await details.getByRole("button", { name: "Watch", exact: true }).click();

      // Held at its third phase, from cold, with nothing measured: no number. The time is the server's: 40 seconds when
      // the page read it, and the few the page took to open since (the database's clock moves on in real time).
      const waiting = panel(page);
      await expect(waiting.locator(".mb-vnc__title")).toHaveText("Starting the desktop…");
      await expect(waiting.locator(".mb-vnc__note")).toHaveText("Starting this chat's computer from cold — this can take a few minutes.");
      const shown = String(await waiting.locator(".mb-vnc__meta").textContent()).trim();
      expect(shown).toMatch(/^Step 3 of 4 · 0:(4\d|5\d)$/u);
      // Its one moving part: the bar's one animation, on transform alone.
      const moving = () => page.evaluate(() => document.querySelector(".mb-vnc__progress-bar")?.getAnimations()
        .map((animation) => Object.keys((animation.effect as KeyframeEffect).getKeyframes()[0]).filter((key) => !["offset", "easing", "composite", "computedOffset"].includes(key))) ?? null);
      expect(await moving()).toEqual([["transform"]]);
      await page.emulateMedia({ reducedMotion: "reduce" });
      expect(await moving(), "still with reduced motion").toEqual([]);
      await page.emulateMedia({ reducedMotion: "no-preference" });

      // Five cold starts measured, 60 to 100 seconds: their median, 80 seconds, is about 2 minutes.
      await knex("computer_starts").insert([60, 70, 80, 90, 100].map((seconds) => ({
        conversation_id: otherId, workspace_id: homeId, server_id: "e2e-measured", cold: true, phase: "tools",
        started_at: knex.raw("now() - interval '1 day'"), ended_at: knex.raw(`now() - interval '1 day' + interval '${seconds} seconds'`),
        outcome: "started", duration_ms: seconds * 1000
      })));
      await told(knex, chatId);
      await expect(waiting.locator(".mb-vnc__note")).toHaveText("Starting this chat's computer from cold — this usually takes about 2 minutes.");

      // Past 2 minutes on the page's clock: late, still at its phase, with Retry and Report a problem.
      await page.clock.fastForward(90000);
      await expect(waiting.locator(".mb-vnc__note")).toHaveText("This is taking longer than usual.");
      await expect(waiting.locator(".mb-vnc__title")).toHaveText("Starting the desktop…");
      await expect(waiting.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
      const helpOpened = context.waitForEvent("page");
      await waiting.getByRole("button", { name: "Report a problem", exact: true }).click();
      const help = await helpOpened;
      expect(new URL(help.url()).hash).toBe("#the-computer-is-taking-a-long-time-to-start");
      expect(new URL(help.url()).pathname.endsWith("/troubleshooting")).toBe(true);
      await help.close();

      // The start fails on its server: its own words, with Retry and Report a problem, and nothing moving.
      await knex("computer_starts").where({ id: startId }).update({ ended_at: knex.raw("now()"), outcome: "failed", duration_ms: 160000, error: FAILED });
      await knex("chat_computers").where({ conversation_id: chatId }).update({ state: "asleep", error: FAILED });
      await told(knex, chatId);
      const failed = page.getByRole("dialog", { name: "This chat's computer" }).getByRole("alert");
      await expect(failed.locator("p")).toHaveText(`The computer didn't start. ${FAILED}`);
      await expect(page.locator(".mb-vnc__progress")).toHaveCount(0);

      // Retry is taken once: the computer starts again (the stand-in's warm start), and a second Retry is refused.
      const retried = page.waitForResponse((response) => response.url().endsWith(`/chats/${chatId}/computer/retry`));
      await failed.getByRole("button", { name: "Retry", exact: true }).click();
      expect((await retried).status()).toBe(200);
      await expect.poll(async () => (await knex("computer_starts").where({ conversation_id: chatId, server_id: serverId }).orderBy("id")
        .select("outcome", "cold", "retry_claimed_at")).map((row) => [row.outcome, row.cold, row.retry_claimed_at !== null])).toEqual([
        ["failed", true, true], ["started", false, false]
      ]);
      const again = await (await homeApi(page)).answer("POST", `/chats/${chatId}/computer/retry`, { start: String(startId) });
      expect([again.status(), (await again.json()).code]).toEqual([409, "computer_start_retried"]);
    } finally {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      await knex("conversations").whereIn("id", [chatId, otherId].filter(Boolean)).del();
      await knex.destroy();
    }
  });
}
