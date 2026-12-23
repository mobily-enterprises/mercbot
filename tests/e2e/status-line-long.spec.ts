import { cleanupAfterEach, connectTestDb, expect, homeWithBen, openShell, seedChat, seedMessage, shell, test } from "./harness";

// The working line keeps to one line however long its step is (docs/ui-style.md, section 2, Overflow: one-line labels
// truncate with an ellipsis, never wrap): a connected app's tool may say up to 160 characters (connectorTools.js,
// accountTools.js), and at 390, 768 and 1280 px the words end in an ellipsis on the line's one row while Stop keeps its
// place beside them, inside the chat. The run is its server's record as a running reply keeps it (agent_runs).
// Run with: vibe64-helper playwright --target test-app test tests/e2e/status-line-long.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

const LONG = `Reading every message in the shared Google Drive folder and the team's calendar to find the dates that suit everyone before writing the plan up${"."}`.padEnd(160, ".");

for (const width of [390, 768, 1280]) {
  test(`a 160-character step stays on one line with an ellipsis, Stop beside it, at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const knex = connectTestDb();
    const home = await homeWithBen(page, knex);
    cleanup.after(async () => {
      await home.remove();
      await knex.destroy();
    });
    expect(LONG).toHaveLength(160);
    const chat = await seedChat(knex, { homeId: home.homeId, title: `Plans ${home.stamp}`, people: [home.owner, home.ben], bots: [home.chef] });
    await seedMessage(knex, { homeId: home.homeId, chatId: chat.id, userId: home.owner, body: { text: "Chef, plan the trip." } });
    await knex("agent_runs").insert({
      conversation_id: chat.chatBotIds.get(home.chef),
      bot_id: home.chef,
      user_id: home.owner,
      stoppable: true,
      started_at: knex.fn.now(),
      heartbeat_at: knex.fn.now(),
      doing: LONG,
      doing_at: knex.fn.now()
    });
    await openShell(page, `?chat=${chat.id}`, home.path);
    // The working line, found as a screen reader finds it (MercbotStatusLine.vue: role status), and its words.
    const status = shell.chat(page).getByRole("status");
    const text = status.getByText(LONG, { exact: true });
    const stop = page.getByRole("button", { name: "Stop Chef" });
    await expect(status).toHaveText(LONG);
    await expect(stop).toBeVisible();

    const words = await text.evaluate((element) => {
      const style = getComputedStyle(element);
      return { height: element.getBoundingClientRect().height, cut: element.scrollWidth > element.clientWidth, overflow: style.textOverflow, wrap: style.whiteSpace };
    });
    expect(words).toEqual({ height: 22, cut: true, overflow: "ellipsis", wrap: "nowrap" });
    // The three read in one frame: the chat glides to its end as it fills (useChatScroll.js), and boxes read one after
    // another during a glide are from different moments.
    const [line, stopBox, chatBox] = await page.evaluate((elements) => elements.map((element) => {
      const { y, height, x, width } = element.getBoundingClientRect();
      return { y, height, x, width };
    }), [await status.elementHandle(), await stop.elementHandle(), await shell.chat(page).elementHandle()]);
    expect(stopBox.height).toBe(30);
    expect(Math.abs((stopBox.y + stopBox.height / 2) - (line.y + line.height / 2)), "Stop sits on the line's one row").toBeLessThanOrEqual(1);
    expect(stopBox.x + stopBox.width, "Stop stays inside the chat").toBeLessThanOrEqual(chatBox.x + chatBox.width);
  });
}
