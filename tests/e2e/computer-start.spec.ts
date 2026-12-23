import { setTestPreviewTime } from "../support/testPreviewClock.mjs";
import { connectTestDb, expect, HOME, openShell, seedChat, shell, skipPause, test, type Page } from "./harness";

// A chat's computer starting (D-280; the owner, 7 Dec 2026: "This screen is VERY static, it looks broken. And it's
// taking a while — we need a specific message if it's a cold start"), on the Test Preview, at 1280 and 390 px (what
// varies with the width, the panel's words and buttons; the rest at 1280 only). A start is held at a phase as another
// server would hold it: its rows (chat_computers waking, computer_starts under way on the live server, so the stand-in
// computers refuse a second start, as a real server does) and the notice each change sends (PostgreSQL's notifications,
// as servers send them). The live view shows the phase, step and time since the start began, that it's starting from
// cold with no number while fewer than 5 cold starts are measured, then about how long once they are, and its one
// moving part; past that time, that it's taking longer than usual, with Retry and Report a problem (which opens the
// help); a failure in the server's own words with Retry, which is taken once and starts the computer again. The page's
// clock is the test's own (page.clock), moved past the expected time, never waited out; the server's, where it reads
// the time since a start began, is held at the moment the test began it (testPreviewClock.mjs).
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/computer-start.spec.ts

test.use({ apiGuard: true });

const FAILED = "The bot's browser didn't answer (its control extension).";

type Db = ReturnType<typeof connectTestDb>;

/** What the page's notices say once a computer's rows change: the notice its server sends (notices.js). */
const told = (knex: Db, chatId: string) =>
  knex.raw("select pg_notify('mercbot_notices', ?)", [JSON.stringify({ topic: "computer", key: chatId, event: {} })]);

/** The live view, full size. */
const liveView = (page: Page) => page.getByRole("dialog", { name: "This chat's computer" });

/** The live view's waiting panel: its status with the start's progress bar (a phone held upright has a status of its own). */
const panel = (page: Page) => liveView(page).getByRole("status").filter({ has: page.getByRole("progressbar") });

/** Five cold starts measured, 60 to 100 seconds, on another chat's computer: their median, 80 seconds, is about 2 minutes. */
const measure = (knex: Db, homeId: string, otherId: string) => knex("computer_starts").insert([60, 70, 80, 90, 100].map((seconds) => ({
  conversation_id: otherId, workspace_id: homeId, server_id: "e2e-measured", cold: true, phase: "tools",
  started_at: knex.raw("now() - interval '1 day'"), ended_at: knex.raw(`now() - interval '1 day' + interval '${seconds} seconds'`),
  outcome: "started", duration_ms: seconds * 1000
})));

for (const width of [1280, 390]) {
  test.describe(`at ${width} px`, () => {
    let knex: Db;
    let chatIds: string[] = [];
    // The cold starts other files measured, put away while a test measures its own and put back after it: what a start
    // is expected to take is the median of the cold starts of every computer in the database.
    let kept: Array<Record<string, unknown>> = [];

    test.beforeEach(async () => {
      knex = connectTestDb();
      chatIds = [];
      kept = await knex("computer_starts").where({ cold: true }).orderBy("id");
      await knex("computer_starts").where({ cold: true }).del();
    });
    test.afterEach(async ({ page }) => {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      await setTestPreviewTime(knex, null);
      await knex("conversations").whereIn("id", chatIds).del();
      const there = new Set((await knex("conversations").whereIn("id", kept.map((row) => row.conversation_id as string)).pluck("id")).map(String));
      const back = kept.filter((row) => there.has(String(row.conversation_id))).map((row) => ({ ...row, phases: JSON.stringify(row.phases) }));
      if (back.length) await knex("computer_starts").insert(back);
      await knex.destroy();
    });

    /**
     * A computer held at its third phase (desktop), from cold, started 40 seconds before on the live server, by the
     * server's time held now (setTestPreviewTime), in a chat of the test's own with the fixtures' bot Otto, with another
     * such chat whose computer's starts are the measured ones; its live view open (Watch) on the page's own clock
     * (page.clock), held still from just before Watch when `still`.
     */
    async function startingFromCold(page: Page, { still = false } = {}) {
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
      const homeId = String(home.id);
      const me = String(home.owner_user_id);
      const otto = String((await knex("bots").where({ workspace_id: homeId, name: "Otto" }).first()).id);
      const title = `Cold start ${width} ${Date.now().toString(36)}`;
      const chatId = String((await seedChat(knex, { homeId, title, people: [me], bots: [otto], madeBy: me })).id);
      chatIds.push(chatId);
      const otherId = String((await seedChat(knex, { homeId, title: `${title} measured`, people: [me], bots: [otto], madeBy: me })).id);
      chatIds.push(otherId);
      const { id: serverId } = (await knex.raw("select id from mercbot_servers where seen_at > now() - interval '45 seconds' order by seen_at desc limit 1")).rows[0];
      const now = new Date();
      await setTestPreviewTime(knex, now);
      await knex("chat_computers").insert({ conversation_id: chatId, workspace_id: homeId, server_id: serverId, state: "waking" });
      const [{ id: startId }] = await knex("computer_starts").insert({
        conversation_id: chatId, workspace_id: homeId, server_id: serverId, cold: true, phase: "desktop",
        phases: JSON.stringify([{ phase: "waking", ms: 0 }, { phase: "sandbox", ms: 9000 }, { phase: "desktop", ms: 30000 }]),
        started_at: new Date(now.getTime() - 40000).toISOString()
      }).returning("id");

      await page.clock.install();
      await openShell(page, `?chat=${chatId}`);
      await shell.chatChip(page, title).click();
      const details = shell.details(page, "Chat details");
      await details.getByRole("tab", { name: "Computer", exact: true }).click();
      // Held a second on from the page's now: the time the view counts on from the server's stays the server's.
      if (still) await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
      await details.getByRole("button", { name: "Watch", exact: true }).click();
      return { homeId, chatId, otherId, serverId: String(serverId), startId: String(startId) };
    }

    /**
     * A cold start that runs late, past the time measured cold starts take (the page's clock moved 90 seconds on), then
     * fails on its server, in its own words, as its server ends it: its rows and their notice.
     */
    async function failedLate(page: Page) {
      const started = await startingFromCold(page);
      const { homeId, chatId, otherId, startId } = started;
      await measure(knex, homeId, otherId);
      await told(knex, chatId);
      await expect(panel(page).getByText("Starting this chat's computer from cold — this usually takes about 2 minutes.", { exact: true })).toBeVisible();
      // Past 2 minutes on the page's clock, moved again if a read of the start (its server's time) came in meanwhile.
      await skipPause(page, 90000, () => expect(panel(page).getByText("This is taking longer than usual.", { exact: true })).toBeVisible({ timeout: 1000 }));
      await knex("computer_starts").where({ id: startId }).update({ ended_at: knex.raw("now()"), outcome: "failed", duration_ms: 160000, error: FAILED });
      await knex("chat_computers").where({ conversation_id: chatId }).update({ state: "asleep", error: FAILED });
      await told(knex, chatId);
      return started;
    }

    test("a computer starting from cold, nothing measured, shows its phase, step and time since it began, and no number", async ({ page }) => {
      await startingFromCold(page, { still: true });
      // The time is the server's: 40 seconds, by its time held, and the page's held still since it read it.
      const waiting = panel(page);
      await expect(waiting.getByText("Starting the desktop…", { exact: true })).toBeVisible();
      await expect(waiting.getByText("Starting this chat's computer from cold — this can take a few minutes.", { exact: true })).toBeVisible();
      await expect(waiting.getByText("Step 3 of 4 · 0:40", { exact: true })).toBeVisible();
    });

    // What moves is the same at every width: once, at a computer's.
    if (width === 1280) {
      test("a computer starting has one moving part, its progress bar's slide on transform alone, still with reduced motion", async ({ page }) => {
        await startingFromCold(page);
        const bar = panel(page).getByRole("progressbar", { name: "Starting the desktop…" });
        const moving = () => bar.evaluate((element) => element.getAnimations({ subtree: true })
          .map((animation) => Object.keys((animation.effect as KeyframeEffect).getKeyframes()[0]).filter((key) => !["offset", "easing", "composite", "computedOffset"].includes(key))));
        await expect.poll(moving).toEqual([["transform"]]);
        await page.emulateMedia({ reducedMotion: "reduce" });
        await expect.poll(moving, { message: "still with reduced motion" }).toEqual([]);
      });
    }

    // How long a start usually takes is read the same at every width: once, at a computer's.
    if (width === 1280) {
      test("once five cold starts are measured, a cold start says about how long it usually takes", async ({ page }) => {
        const { homeId, chatId, otherId } = await startingFromCold(page);
        const waiting = panel(page);
        await expect(waiting.getByText("Starting this chat's computer from cold — this can take a few minutes.", { exact: true })).toBeVisible();
        await measure(knex, homeId, otherId);
        await told(knex, chatId);
        await expect(waiting.getByText("Starting this chat's computer from cold — this usually takes about 2 minutes.", { exact: true })).toBeVisible();
      });
    }

    test("past the time a cold start usually takes, it says it's late, still at its phase, with Retry and Report a problem, which opens the help", async ({ page, context }) => {
      const { homeId, chatId, otherId } = await startingFromCold(page);
      const waiting = panel(page);
      await measure(knex, homeId, otherId);
      await told(knex, chatId);
      await expect(waiting.getByText("Starting this chat's computer from cold — this usually takes about 2 minutes.", { exact: true })).toBeVisible();
      // Past 2 minutes on the page's clock, moved again if a read of the start (its server's time) came in meanwhile.
      await skipPause(page, 90000, () => expect(waiting.getByText("This is taking longer than usual.", { exact: true })).toBeVisible({ timeout: 1000 }));
      await expect(waiting.getByText("Starting the desktop…", { exact: true })).toBeVisible();
      await expect(waiting.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
      const helpOpened = context.waitForEvent("page");
      await waiting.getByRole("button", { name: "Report a problem", exact: true }).click();
      const help = await helpOpened;
      expect(new URL(help.url()).hash).toBe("#the-computer-is-taking-a-long-time-to-start");
      expect(new URL(help.url()).pathname.endsWith("/troubleshooting")).toBe(true);
      await help.close();
    });

    test("a start that fails shows the server's own words with Retry and nothing moving", async ({ page }) => {
      await failedLate(page);
      const failed = liveView(page).getByRole("alert");
      await expect(failed.getByText(`The computer didn't start. ${FAILED}`, { exact: true })).toBeVisible();
      await expect(failed.getByRole("button", { name: "Retry", exact: true })).toBeVisible();
      await expect(liveView(page).getByRole("progressbar")).toHaveCount(0);
    });

    // A Retry taken is the same at every width: once, at a computer's.
    if (width === 1280) {
      // A second Retry of the same start is refused (409 computer_start_retried): tests/server/computerServers.integration.test.js.
      test("a failed start's Retry is taken once: the computer starts again", async ({ page }) => {
        const { chatId, serverId } = await failedLate(page);
        const failed = liveView(page).getByRole("alert");
        await expect(failed.getByText(`The computer didn't start. ${FAILED}`, { exact: true })).toBeVisible();
        // Retry: the computer starts again (the stand-in's warm start).
        const retried = page.waitForResponse((response) => response.url().endsWith(`/chats/${chatId}/computer/retry`));
        await failed.getByRole("button", { name: "Retry", exact: true }).click();
        expect((await retried).status()).toBe(200);
        await expect.poll(async () => (await knex("computer_starts").where({ conversation_id: chatId, server_id: serverId }).orderBy("id")
          .select("outcome", "cold", "retry_claimed_at")).map((row) => [row.outcome, row.cold, row.retry_claimed_at !== null])).toEqual([
          ["failed", true, true], ["started", false, false]
        ]);
      });
    }
  });
}
