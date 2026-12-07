import { connectTestDb, expect, homeWithBen, openShell, seedChat, shell, test } from "./harness";

// Work refused with what one person has to do first (meter.js refuseWork's ask, D-281), on the Test Preview target, at a
// phone's width and a desktop's, in a home of each test's own with Ben Rossi and the owner's bot Chef. The stand-in
// computer refuses a step that "needs my agreement" once, asking the person whose step it is to agree
// (standInDesktops.js); the stand-in model takes the step the person names and says what came of it (standInModel.mjs).
// The owner asks Chef for that step: the chat shows Chef's reply naming the owner and the card, and one card for the
// owner with its action; pressed (Mercbot's own extensions.answerAsk, which does nothing), the card says it's done and
// Chef takes the step again, which goes through. A card for Ben, as the server writes one, tells the owner only Ben can
// do it, with no action. Each test deletes the home and the person it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/ask-card.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const STEP = "send the form that needs my agreement";
const CARD = { title: "Agree to the test copy's terms", body: "This test copy asks you to agree before that step goes through.", action: "Agree" };
const told = (name: string) => `Refused: ${name} has to agree to the test copy's terms first. A card for ${name} to do that is in this ` +
  `chat now, and it's the only place to do it: say so, name no other place, and stop here. Once ${name} has done it, you'll be asked to try again.`;

for (const width of [390, 1280]) {
  test(`a refused step leaves its card for the person it names, whose action lets the bot take it again (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 800 });
    const knex = connectTestDb();
    const home = await homeWithBen(page, knex);
    try {
      const owner = await knex("users").where({ id: home.owner }).first("display_name", "email");
      const name = owner.display_name || String(owner.email).split("@")[0];
      const chat = await seedChat(knex, { homeId: home.homeId, direct: { userId: home.owner, botId: home.chef } });
      await openShell(page, `?chat=${chat.id}`, home.path);
      const messages = shell.chat(page).locator("[data-message-id]");
      const card = shell.chat(page).locator("section.mb-ask");

      await shell.composer(page).fill(`Use the web page to ${STEP}`);
      await shell.composer(page).press("Enter");
      await expect(messages.filter({ hasText: told(name) })).toHaveCount(1);
      await expect(card).toHaveCount(1);
      await expect(card.locator(".mb-choice__question")).toHaveText(CARD.title);
      await expect(card.locator(".mb-choice__subline")).toHaveText(CARD.body);

      await card.getByRole("button", { name: CARD.action }).click();
      await expect(card).toContainText("Done");
      await expect(card.getByRole("button", { name: CARD.action })).toHaveCount(0);
      await expect(messages.filter({ hasText: `Done on the web page: ${STEP}.` })).toHaveCount(1);
      await expect(card).toHaveCount(1);
    } finally {
      await home.remove();
      await knex.destroy();
    }
  });

  test(`a card for someone else says only they can do it, with no action (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 600 ? 844 : 800 });
    const knex = connectTestDb();
    const home = await homeWithBen(page, knex);
    try {
      const room = await seedChat(knex, { homeId: home.homeId, title: `Forms ${home.stamp}`, people: [home.owner, home.ben], bots: [home.chef] });
      await knex("messages").insert({
        workspace_id: home.homeId, conversation_id: room.id, author_bot_id: home.chef, role: "bot", kind: "choice",
        body: {
          purpose: "ask", question: CARD.title, subline: CARD.body, options: [CARD.action], multi: false, chosen: null,
          ask: { code: "test_terms" }, for: { id: home.ben, name: "Ben Rossi" }, authorName: "Chef"
        }
      });
      await openShell(page, `?chat=${room.id}`, home.path);
      const card = shell.chat(page).locator("section.mb-ask");

      await expect(card).toContainText("Only Ben Rossi can do this.");
      await expect(card.getByRole("button")).toHaveCount(0);
    } finally {
      await home.remove();
      await knex.destroy();
    }
  });
}
