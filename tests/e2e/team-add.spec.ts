import type { Page } from "@playwright/test";
import { addBotsShots, addedNote, answered, connectTestDb, expect, homeApi, keepShot, newHome, noApps, openShell, shell, test } from "./harness";

// Add bots' A ready-made set (D-105, D-109) as a person meets it, on the Test Preview target, in a home of the test's
// own. Bots' + (Add bots) opens on its two ways to choose; A ready-made set lists the sets under For home and life and
// For work; Small shop shows its five bots, all ticked, and adds the three left ticked to the home, in the set's order,
// listed in the sidebar's Bots beside Planner, the bot of the home's Calendar (D-277) (all shown, with no chat yet). They
// make no chats of their own (D-112): the welcome chat introduces them, not Planner, and a [Message] there opens a bot's
// direct chat. Opened again, Small shop says which three are
// already in this home and adds only the other two. Screenshots
// light, dark and phone. The test deletes the home it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/team-add.spec.ts
const SHOP = ["Restock", "Chorus", "Kindly", "Docket", "Rapport"];
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

const addBotsDialog = (page: Page) => page.getByRole("dialog", { name: "Add bots" });
/** The names in the sidebar's Bots, its "N more" opened. */
async function botNames(page: Page) {
  const bots = shell.section(page, "Bots");
  const more = bots.locator("button.mb-more", { hasText: /\d+ more/u });
  if (await more.isVisible()) await more.click();
  return bots.locator(".mb-row__name");
}
const appsRead = (page: Page) => page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/apps-templates"));
const teamAdded = (page: Page) => answered(page, "POST", /\/teams\/shop$/u);

/** Bots' + (Add bots) → A ready-made set: the list of sets. */
async function openTeams(page: Page) {
  await shell.section(page, "Bots").getByRole("button", { name: "Add bots", exact: true }).click();
  const dialog = addBotsDialog(page);
  await dialog.getByRole("button", { name: /^A ready-made set/u }).click();
  await expect(dialog.getByRole("heading", { name: "A ready-made set" })).toBeVisible();
  return dialog;
}

test("A ready-made set adds the bots ticked to the home in the set's order, introduced in the welcome chat, and only the bots the home hasn't got", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let homeId = "";
  try {
    const { slug } = await newHome(page, `Corner ${Date.now().toString(36)}`);
    homeId = String((await knex("workspaces").where({ slug }).first()).id);
    // The person's welcome chat with Mercbot, as their first visit makes it, its welcome put aside for this test, and the
    // home's everyone chat made with it (D-294). The shell opens on the welcome chat, as at that first visit.
    const api = await homeApi(page, `/w/${slug}`);
    const { chat: welcome } = await api.post("/chats/welcome");
    await knex("conversations").where({ id: welcome.id }).update({ onboarding_step: null });
    const everyone = String((await knex("conversations").where({ workspace_id: homeId, everyone: true }).first()).id);
    await openShell(page, `?chat=${welcome.id}`, `/w/${slug}`);

    const dialog = await openTeams(page);
    // Two for home and life, then the ten for work (D-109).
    const forHome = dialog.getByRole("region", { name: "For home and life" });
    const forWork = dialog.getByRole("region", { name: "For work" });
    await expect(forHome.getByRole("heading", { name: "For home and life" })).toBeVisible();
    await expect(forHome.locator(".mb-team__choice strong")).toHaveText(["Busy household", "Personal life"]);
    await expect(forWork.locator(".mb-team__choice")).toHaveCount(10);
    await expect(forWork.getByRole("button", { name: /^Small shop/u })).toBeVisible();
    await addBotsShots(page, testInfo, "add-a-team-list");

    const shopApps = appsRead(page);
    await dialog.getByRole("button", { name: /^Small shop/u }).click();
    for (const botName of SHOP) await expect(dialog.getByRole("checkbox", { name: `Add ${botName}` })).toBeChecked();
    await expect(dialog.getByRole("button", { name: "Add 5 bots" })).toBeEnabled();
    await shopApps;
    await addBotsShots(page, testInfo, "add-a-team-detail", async () => {
      const lastApp = dialog.getByRole("checkbox", { name: /^Also set up its .+ app/u }).last();
      await lastApp.scrollIntoViewIfNeeded();
      await expect(lastApp, "the last app box clears the foot").toBeInViewport({ ratio: 1 });
      await keepShot(page, testInfo.outputPath("add-a-team-detail-phone-end.png"));
    });
    await dialog.getByRole("checkbox", { name: "Add Kindly" }).uncheck();
    await dialog.getByRole("checkbox", { name: "Add Rapport" }).uncheck();
    await noApps(dialog);
    const shopAdded = teamAdded(page);
    await dialog.getByRole("button", { name: "Add 3 bots" }).click();
    const shopAnswer = await shopAdded;
    const asked = shopAnswer.request().postDataJSON();
    expect([Object.keys(asked), asked.templates.length], "the templates ticked, and no section").toEqual([["templates"], 3]);
    const shopBody = await shopAnswer.json();
    expect([shopBody.added.length, shopBody.skipped]).toEqual([3, []]);
    expect(shopBody).not.toHaveProperty("section");
    await expect(dialog).toBeHidden();
    const nameOf = (id: string) => shopBody.bots.find((bot: { id: string }) => String(bot.id) === String(id))?.name;
    expect(shopBody.added.map(nameOf), "in the set's order").toEqual(["Restock", "Chorus", "Docket"]);
    await expect(page.getByText(addedNote(shopBody))).toBeVisible();
    // No chat with them yet, and still shown: a section of seven or fewer shows every entry, with no "N more" (4c94837).
    await expect(shell.section(page, "Bots").getByRole("button", { name: /^\d+ more$/u })).toHaveCount(0);
    await expect(await botNames(page), "Mercbot, then the three and Calendar's Planner by name").toHaveText(["Mercbot", "Chorus", "Docket", "Planner", "Restock"]);
    await expect(shell.chat(page), "no chat opens: the welcome chat stays").toHaveAttribute("aria-label", "Mercbot");
    const chatsNow = async () => (await api.get("/chats?hidden=1&archived=1")).chats.map((chat: { id: string }) => String(chat.id)).sort();
    expect(await chatsNow(), "they make no chats: only the welcome chat and the home's everyone chat").toEqual([String(welcome.id), everyone].sort());

    // The welcome chat introduces them, a [Message] for each; Restock's opens its direct chat.
    await shell.chatRow(page, "Mercbot").click();
    await expect(shell.chat(page).getByText("Your home's new bots are here: Restock, Chorus and Docket. Start a chat with one of them whenever you like."))
      .toBeVisible();
    await expect.poll(() => shell.chat(page).locator(".mb-bubble__team-member").evaluateAll((all) => all.map((one) => one.getAttribute("aria-label"))))
      .toEqual(["Message Restock", "Message Chorus", "Message Docket"]);
    await shell.chat(page).getByRole("button", { name: "Message Restock" }).click();
    await expect(shell.chat(page)).toHaveAttribute("aria-label", "Restock");
    await expect(shell.chatRow(page, "Restock")).toBeVisible();

    // Small shop again: the three it has say so, and only the other two are added.
    const againApps = appsRead(page);
    const again = await openTeams(page);
    await again.getByRole("button", { name: /^Small shop/u }).click();
    for (const botName of ["Restock", "Chorus", "Docket"]) {
      const there = again.getByRole("checkbox", { name: `${botName}, already in this home` });
      await expect(there).toBeDisabled();
      await expect(there).not.toBeChecked();
    }
    await expect(again.getByText("Already in this home")).toHaveCount(3);
    await expect(again.getByRole("button", { name: "Add 2 bots" })).toBeEnabled();
    await againApps;
    await addBotsShots(page, testInfo, "small-shop-again");
    await noApps(again);
    const rest = teamAdded(page);
    await again.getByRole("button", { name: "Add 2 bots" }).click();
    const restBody = await (await rest).json();
    expect([restBody.added.length, restBody.skipped]).toEqual([2, []]);
    await expect(page.getByText(addedNote(restBody))).toBeVisible();
    await expect(await botNames(page), "Mercbot, Planner and the set's five").toHaveCount(7);
    for (const botName of [...SHOP, "Planner"]) await expect((await botNames(page)).filter({ hasText: new RegExp(`^${botName}$`, "u") })).toHaveCount(1);

    const kept = await knex("bots").where({ workspace_id: homeId, is_main: false }).select("id", "library_template");
    expect(kept.map((row) => row.library_template).sort(), "the set's five and Calendar's Planner, never two bots on one template")
      .toEqual(["customer-follow-up", "planner", "receipts-and-invoices", "review-replies", "shop-stock-keeper", "social-post-calendar"]);
    const directs = await knex("conversations").whereIn("direct_bot_id", kept.map((row) => row.id)).count("* as n").first();
    expect(Number(directs?.n), "a direct chat only for the bot someone messaged").toBe(1);
  } finally {
    if (page.url() !== "about:blank") await page.goto("about:blank");
    if (homeId) {
      await knex("bots").where({ workspace_id: homeId }).del();
      await knex("workspace_settings").where({ workspace_id: homeId }).del();
      await knex("workspace_memberships").where({ workspace_id: homeId }).del();
      await knex("workspaces").where({ id: homeId }).del();
    }
    await knex.destroy();
  }
});
