import { cleanupAfterEach, connectTestDb, expect, homeWithBen, openShell, seedChat, shell, test } from "./harness";

// Work refused with what one person has to do first (meter.js refuseWork's ask, D-281), on the Test Preview target, at a
// phone's width and a desktop's (the page resized in place), in a home of the test's own with Ben Rossi and the owner's
// bot Chef. The stand-in computer refuses a step that "needs my agreement" once, asking the person whose step it is to
// agree (standInDesktops.js); the stand-in model takes the step the person names and says what came of it
// (standInModel.mjs). The owner asks Chef for that step: the chat shows Chef's reply naming the owner and the card, and
// one card for the owner with its action; pressed (Mercbot's own extensions.answerAsk, which does nothing), the card says
// it's done and Chef takes the step again, which goes through. A card for someone else, as the server writes one, says
// only they can do it, with no action: tests/client/askCardOthersView.vitest.js. The test deletes the home and the
// person it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/ask-card.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

const STEP = "send the form that needs my agreement";
const CARD = { title: "Agree to the test copy's terms", body: "This test copy asks you to agree before that step goes through.", action: "Agree" };
const told = (name: string) => `Refused: ${name} has to agree to the test copy's terms first. A card for ${name} to do that is in this ` +
  `chat now, and it's the only place to do it: say so, name no other place, and stop here. Once ${name} has done it, you'll be asked to try again.`;

const PHONE = { width: 390, height: 844 };
const COMPUTER = { width: 1280, height: 800 };

test("a refused step leaves its card for the person it names, whose action lets the bot take it again", async ({ page }) => {
  await page.setViewportSize(PHONE);
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  cleanup.after(async () => {
    await home.remove();
    await knex.destroy();
  });
  const owner = await knex("users").where({ id: home.owner }).first("display_name", "email");
  const name = owner.display_name || String(owner.email).split("@")[0];
  const chat = await seedChat(knex, { homeId: home.homeId, direct: { userId: home.owner, botId: home.chef } });
  await openShell(page, `?chat=${chat.id}`, home.path);
  // The card: a region named by its question.
  const card = shell.chat(page).getByRole("region", { name: CARD.title, exact: true });

  await shell.composer(page).fill(`Use the web page to ${STEP}`);
  await shell.composer(page).press("Enter");
  await expect(shell.chat(page).getByText(told(name))).toHaveCount(1);
  await expect(card).toHaveCount(1);
  // The card's words and its action show at a phone's width and a computer's (the page resized in place); what the
  // action does is the same at both, and taken once.
  for (const size of [PHONE, COMPUTER]) {
    await page.setViewportSize(size);
    await expect(card.getByText(CARD.title, { exact: true }), `at ${size.width} px`).toBeVisible();
    await expect(card.getByText(CARD.body, { exact: true }), `at ${size.width} px`).toBeVisible();
    await expect(card.getByRole("button", { name: CARD.action }), `at ${size.width} px`).toBeVisible();
  }

  await card.getByRole("button", { name: CARD.action }).click();
  await expect(card.getByText("Done", { exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: CARD.action })).toHaveCount(0);
  await expect(shell.chat(page).getByText(`Done on the web page: ${STEP}.`)).toHaveCount(1);
  await expect(card).toHaveCount(1);
  await page.setViewportSize(PHONE);
  await expect(card.getByText("Done", { exact: true }), "done, at a phone's width").toBeVisible();
});
