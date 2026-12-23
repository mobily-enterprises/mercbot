import type { TestInfo } from "@playwright/test";
import { cleanupAfterEach, connectTestDb, expect, homeWithBen, keepShot, openShell, seedChat, seedMessage, shell, shotPath, test, type Page } from "./harness";

// The person's requests of 2026-12-03 on the page. A tiny bot is a cloud with big manga eyes (D-229): the "seen" mark a
// bot put on Ben's message, the bot mentioned in a reply and the React button's icon. A bot thinking it over plays
// tricks (D-228): its face on the status line takes a trick's class within a few seconds, and the line rolls its
// thinking words; with reduced motion, none. The run is its server's record as a running reply keeps it (agent_runs,
// its step the start of a turn: "Thinking it over…"); no model.
// The clouds and the tricking face are drawn at 1280 and 390px (the page resized in place, the only part that varies);
// what they do is checked once. Screenshots at both, and the tiny clouds drawn large and at their sizes, for the eyes to
// be checked by eye.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/tiny-bots.spec.ts
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await keepShot(page, shotPath(testInfo, name));
}

/** The seen mark and the React icon as the page drew them, copied at 96 to 14px (74px as on the intro) into a page of their own. */
async function gallery(page: Page, testInfo: TestInfo) {
  const drawn = await page.evaluate(() => ({
    cloud: document.querySelector(".mb-reaction svg.mb-tiny-cloud")?.outerHTML || "",
    react: document.querySelector(".mb-message--bot .mb-action svg")?.outerHTML || ""
  }));
  const sized = (svg: string, size: number) => svg.replace(/width="[^"]*"/u, `width="${size}"`).replace(/height="[^"]*"/u, `height="${size}"`);
  const rows = [96, 74, 48, 24, 20, 18, 16, 14].map((size) => `<div class="row"><span>${size}px</span><span class="icon" style="width:${size}px;height:${size}px">${sized(drawn.cloud, size)}</span><span class="icon" style="width:${size}px;height:${size}px">${drawn.react}</span></div>`);
  const other = await page.context().newPage();
  await other.setViewportSize({ width: 480, height: 520 });
  await other.setContent(`<style>body{font:13px system-ui;margin:16px;background:#f9f9ff;color:#44474e}.row{display:flex;align-items:center;gap:24px;margin:8px 0}.row>span:first-child{width:44px}.icon svg{width:100%;height:100%;fill:currentColor}</style>${rows.join("")}`);
  await expect(other.locator("svg.mb-tiny-cloud")).toHaveCount(8);
  await keepShot(other, shotPath(testInfo, "tiny-clouds-gallery.png"));
  await other.close();
}

test("a bot's seen mark, a mentioned bot and React are tiny clouds, and a thinking bot plays tricks", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  cleanup.after(async () => {
    await home.remove();
    await knex.destroy();
  });
  const chat = await seedChat(knex, { homeId: home.homeId, title: `Kitchen ${home.stamp}`, people: [home.owner, home.ben], bots: [home.chef] });
  await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, userId: home.ben, body: { text: "Is the oven on?", authorName: "Ben Rossi", reactions: { [`bot:${home.chef}`]: "👀" } } });
  await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, botId: home.chef, body: { text: `Yes. Ask <@bot:${home.chef}> again in ten minutes.`, mentions: [{ id: home.chef, name: "Chef", color: "#E65100" }] } });
  await knex("agent_runs").insert({ conversation_id: chat.chatBotIds.get(home.chef), bot_id: home.chef, user_id: home.ben, started_at: knex.fn.now(), heartbeat_at: knex.fn.now(), doing: "Thinking it over…", doing_at: knex.fn.now() });

  // The face's tricks and the rolling words are the page's own timers (thinkingMotion.js), moved on the test's clock.
  await page.clock.install();
  await openShell(page, `?chat=${chat.id}`, home.path);
  const seen = shell.chat(page).getByRole("img", { name: "Seen by Chef", exact: true });
  const botsMessage = shell.chat(page).locator("[data-message-id]").filter({ hasText: "again in ten minutes." });
  const status = shell.chat(page).getByRole("status");
  const face = status.locator(".mb-face");
  /**
   * Moves the page's clock until the face plays a trick: the first comes 400 ms after the thinking starts, and each
   * rests at most 2.8 s after the one before (thinkingMotion.js), so 4 s of the clock always reaches one.
   */
  const untilTrick = async () => {
    for (let moved = 0; moved < 4000 && !/mb-face--trick-/u.test((await face.getAttribute("class")) || ""); moved += 200) await page.clock.runFor(200);
    await expect(face).toHaveClass(/mb-face--trick-/u);
  };
  /**
   * The tiny clouds and the tricking face drawn at `width` (the page resized in place): the only part that varies with
   * the width, checked at a computer's and a phone's; what they do is the same at both, and checked once.
   */
  const drawnAt = async (width: number) => {
    await page.setViewportSize({ width, height: 800 });
    await expect(seen).toBeVisible();
    // The drawing is what's checked here (tinyCloud.js): two big eye whites.
    await expect(seen.locator("ellipse[rx='14'][ry='18.5']"), `two big eye whites (${width}px)`).toHaveCount(2);
    await expect(botsMessage.getByText("Chef", { exact: true }).locator("svg ellipse[rx='14']"), `the mentioned bot's two big eye whites (${width}px)`).toHaveCount(2);
    // Thinking it over: the face plays a trick within a few seconds. It is drawn only (the face is hidden from a screen
    // reader, and what is read out stays "Thinking it over…", D-228): its class is what shows.
    await untilTrick();
    await shot(page, testInfo, `thinking-trick-${width}.png`);
  };

  await drawnAt(1280);
  // The words roll, drawn only as the trick is: the next word comes each 2.4 s (thinkingMotion.js WORD_MS).
  await page.clock.runFor(2400);
  await expect(status.locator(".mb-status__word--shown")).not.toHaveText("Thinking it over…");
  await shot(page, testInfo, "thinking-words-1280.png");
  // The React button on a bot's message is the smiling tiny cloud.
  await botsMessage.getByText("again in ten minutes.", { exact: false }).hover();
  await shot(page, testInfo, "seen-and-react-1280.png");
  // The tiny clouds drawn from the page's own, large and at their sizes, for checking the eyes by eye.
  await gallery(page, testInfo);

  await drawnAt(390);
  await botsMessage.getByText("again in ten minutes.", { exact: false }).hover();
  await shot(page, testInfo, "seen-and-react-390.png");

  // Less motion: no trick, and the words hold, on a clock the test moves past several tricks' and words' time.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  await openShell(page, `?chat=${chat.id}`, home.path);
  await expect(status).toHaveText("Thinking it over…");
  await page.clock.runFor(8000);
  await expect(face).not.toHaveClass(/mb-face--trick-/u);
  // The line holds its words alone: rolling, it would hold every thinking word too (MercbotStatusLine.vue).
  await expect(status).toHaveText("Thinking it over…");
});
