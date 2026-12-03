import path from "node:path";
import type { TestInfo } from "@playwright/test";
import { connectTestDb, expect, homeWithBen, keepShot, openShell, seedChat, seedMessage, test, type Page } from "./harness";

// The person's requests of 2026-12-03 on the page. A tiny bot is a cloud with big manga eyes (D-229): the "seen" mark a
// bot put on Ben's message, the bot mentioned in a reply and the React button's icon. A bot thinking it over plays
// tricks (D-228): its face on the status line takes a trick's class within a few seconds, and the line rolls its
// thinking words; with reduced motion, none. The run is its server's record as a running reply keeps it (agent_runs,
// its step the start of a turn: "Thinking it over…"); no model.
// Screenshots at 390 and 1280px, and the tiny clouds drawn large and at their sizes, for the eyes to be checked by eye.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/tiny-bots.spec.ts
test.use({ apiGuard: true });

const shotPath = (info: TestInfo, name: string) => (process.env.SHOTS_DIR ? path.join(process.env.SHOTS_DIR, name) : info.outputPath(name));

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

for (const width of [1280, 390]) {
  test(`a bot's seen mark, a mentioned bot and React are tiny clouds, and a thinking bot plays tricks (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 800 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
    const knex = connectTestDb();
    const home = await homeWithBen(page, knex);
    try {
      const chat = await seedChat(knex, { homeId: home.homeId, title: `Kitchen ${home.stamp}`, people: [home.owner, home.ben], bots: [home.chef] });
      await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, userId: home.ben, body: { text: "Is the oven on?", authorName: "Ben Rossi", reactions: { [`bot:${home.chef}`]: "👀" } } });
      await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, botId: home.chef, body: { text: `Yes. Ask <@bot:${home.chef}> again in ten minutes.`, mentions: [{ id: home.chef, name: "Chef", color: "#E65100" }] } });
      await knex("agent_runs").insert({ conversation_id: chat.chatBotIds.get(home.chef), bot_id: home.chef, user_id: home.ben, started_at: knex.fn.now(), heartbeat_at: knex.fn.now(), doing: "Thinking it over…", doing_at: knex.fn.now() });

      await openShell(page, `?chat=${chat.id}`, home.path);
      const seen = page.locator(".mb-reaction svg.mb-tiny-cloud");
      await expect(seen).toHaveAttribute("aria-label", "Seen by Chef");
      await expect(seen.locator("ellipse[rx='14'][ry='18.5']"), "two big eye whites").toHaveCount(2);
      await expect(page.locator(".mb-mention-chip svg.mb-tiny-cloud ellipse[rx='14']")).toHaveCount(2);

      // Thinking it over: the face plays a trick within a few seconds; the words roll.
      const face = page.locator(".mb-status__line svg.mb-face");
      await expect(face).toHaveClass(/mb-face--trick-/u, { timeout: 4000 });
      await shot(page, testInfo, `thinking-trick-${width}.png`);
      await expect(page.locator(".mb-status__word--shown")).not.toHaveText("Thinking it over…", { timeout: 4000 });
      await shot(page, testInfo, `thinking-words-${width}.png`);

      // The React button on a bot's message is the smiling tiny cloud.
      await page.locator(".mb-message--bot .mb-bubble").last().hover();
      await shot(page, testInfo, `seen-and-react-${width}.png`);

      // The tiny clouds drawn from the page's own, large and at their sizes, for checking the eyes by eye.
      if (width === 1280) await gallery(page, testInfo);

      // Less motion: no trick, and the words hold, on a clock the test moves past several tricks' and words' time.
      await page.clock.install();
      await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
      await openShell(page, `?chat=${chat.id}`, home.path);
      await expect(page.locator(".mb-status__text")).toHaveText("Thinking it over…");
      await page.clock.runFor(8000);
      await expect(face).not.toHaveClass(/mb-face--trick-/u);
      await expect(page.locator(".mb-status__roll")).toHaveCount(0);
    } finally {
      await home.remove();
      await knex.destroy();
    }
  });
}
