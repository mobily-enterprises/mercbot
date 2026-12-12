import type { Page } from "@playwright/test";
import { addBotsShots, addedNote, answered, connectTestDb, expect, homeApi, newHome, noApps, openShell, removeHome, shell, test } from "./harness";

// Add bots' Describe what you need and Suggested bots (D-109) as a person meets it, on the Test Preview target, in a
// home of the test's own. The target's AI is the stand-in model (tools/standInModel.mjs): it plans the library bots
// whose tag the request names, plus a new bot for its last word that names none, and writes a new bot's template on the
// name, tag and job it was given. A shop's request shows Kindly and Restock from the library, each with why, and a new
// Rota, its template written meanwhile, with what it learns as it works and all of it on Read it all; Not quite right? adds a
// Payroll, keeping Rota's template; Add 3 bots makes Restock, Rota and Payroll, in the order suggested, new templates
// with them, listed in the sidebar's Bots beside Planner, the bot of the home's Calendar (D-277), with no chats of their
// own (D-112): the welcome chat introduces them, and not Planner. In a home with Restock, Add bots asks what's missing
// and Restock says it's already there (a request too short to plan from gets a question: addBotsPlanQuestion.vitest.js,
// botPlans.test.js). Screenshots light, dark and phone. Each test deletes the home it makes.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/add-bots-describe.spec.ts
test.use({ apiGuard: true });

const REQUEST = "I run a small shop and need help with stock, reviews and the staff rota";

type Db = ReturnType<typeof connectTestDb>;

/**
 * A home of the test's own, made as New home makes it, with the person's welcome chat with Mercbot, as their first visit
 * makes it, its welcome put aside for the test, and the home's everyone chat made with it (D-294). The shell opens on
 * the welcome chat, as at that first visit.
 */
async function shopHome(page: Page, knex: Db) {
  const { slug, path } = await newHome(page, `Shop ${Date.now().toString(36)}`);
  const homeId = String((await knex("workspaces").where({ slug }).first()).id);
  const api = await homeApi(page, path);
  const { chat: welcome } = await api.post("/chats/welcome");
  await knex("conversations").where({ id: welcome.id }).update({ onboarding_step: null });
  const everyone = String((await knex("conversations").where({ workspace_id: homeId, everyone: true }).first()).id);
  return { path, homeId, api, welcome, everyone };
}

/** Bots' + (Add bots), which opens on Describe what you need. */
async function openAddBots(page: Page) {
  await shell.section(page, "Bots").getByRole("button", { name: "Add bots", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add bots" });
  await expect(dialog.getByRole("textbox", { name: "Describe what you need" })).toBeVisible();
  return dialog;
}

test("Describe what you need suggests library and new bots, checked before Add makes them with their templates", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let homeId = "";
  try {
    const home = await shopHome(page, knex);
    homeId = home.homeId;
    const { api, welcome, everyone } = home;
    await openShell(page, `?chat=${welcome.id}`, home.path);

    const drafts: Array<{ bot: { name: string } }> = [];
    page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/bots/templates/draft")) drafts.push(request.postDataJSON());
    });
    const dialog = await openAddBots(page);
    const describe = dialog.getByRole("textbox", { name: "Describe what you need" });
    await expect(describe).toHaveAttribute("placeholder", /dog-grooming salon/u);
    await expect(dialog.getByText("or choose yourself")).toBeVisible();
    await describe.fill(REQUEST);
    await addBotsShots(page, testInfo, "add-bots-describe");

    const planned = answered(page, "POST", /\/bots\/plan$/u);
    await dialog.getByRole("button", { name: "Suggest bots" }).click();
    expect((await planned).request().postDataJSON()).toEqual({ describe: REQUEST });
    await expect(dialog.getByRole("heading", { name: "Suggested bots" })).toBeVisible();
    await expect(dialog.getByText(`For: “${REQUEST}”`)).toBeVisible();
    const library = dialog.getByRole("region", { name: "From Mercbot's library" });
    const fresh = dialog.getByRole("region", { name: "New, written for this home" });
    for (const name of ["Kindly", "Restock"]) await expect(library.getByRole("checkbox", { name: `Add ${name}` })).toBeChecked();
    await expect(library.getByText("Why: You mentioned stock.")).toBeVisible();
    await expect(fresh.getByRole("checkbox", { name: "Add Rota" })).toBeChecked();
    await expect(fresh.getByText("Learns as it works: What matters most to them in this job; How often they want to hear from you")).toBeVisible();
    expect(drafts.map((draft) => draft.bot.name), "one call per new bot, as soon as the plan shows").toEqual(["Rota"]);
    await expect(dialog.getByRole("textbox", { name: "Section in your sidebar" }), "bots go in Bots, never in a section").toHaveCount(0);
    await fresh.getByRole("button", { name: "Read it all" }).click();
    await expect(fresh.getByText("You are Rota. Your job: Helps with rota. Ask before anything leaves this chat, and say what you did.")).toBeVisible();
    await addBotsShots(page, testInfo, "suggested-bots");

    // Not quite right? plans again from the plan before; Rota's template is kept, and only Payroll's is written.
    const changed = answered(page, "POST", /\/bots\/plan$/u);
    await dialog.getByRole("textbox", { name: "Not quite right?" }).fill("Add someone for the payroll");
    await dialog.getByRole("button", { name: "Change", exact: true }).click();
    const asked = (await changed).request().postDataJSON();
    expect([asked.describe, asked.change, asked.plan.bots.map((bot: { key: string }) => bot.key)])
      .toEqual([REQUEST, "Add someone for the payroll", ["library:review-replies", "library:shop-stock-keeper", "new:rota"]]);
    await expect(fresh.getByRole("checkbox", { name: "Add Payroll" })).toBeChecked();
    await expect(fresh.getByText(/Learns as it works: /u)).toHaveCount(2);
    expect(drafts.map((draft) => draft.bot.name)).toEqual(["Rota", "Payroll"]);

    await library.getByRole("checkbox", { name: "Add Kindly" }).uncheck();
    await noApps(dialog);
    const added = answered(page, "POST", /\/bots\/batch$/u);
    await dialog.getByRole("button", { name: "Add 3 bots" }).click();
    const batch = (await added).request().postDataJSON();
    expect(batch, "no section").not.toHaveProperty("section");
    expect(batch.bots.map((bot: { library?: string, name?: string }) => bot.library || bot.name)).toEqual(["shop-stock-keeper", "Rota", "Payroll"]);
    expect(batch.bots.slice(1).map((bot: { draft: { tag: string } }) => bot.draft.tag)).toEqual(["rota", "payroll"]);
    const answer = await (await added).json();
    expect([answer.added.length, answer.skipped]).toEqual([3, []]);
    await expect(dialog).toBeHidden();
    await expect(page.getByText(addedNote(answer))).toBeVisible();
    // A section of seven or fewer shows every entry, with none under "N more" (4c94837). Planner came with the home's
    // Calendar as the page first opened it (D-277).
    const bots = shell.section(page, "Bots");
    // Mercbot, then the three and Calendar's Planner by name, in order.
    await shell.expectRows(bots, ["Mercbot", "Payroll", "Planner", "Restock", "Rota"]);
    await expect(bots.getByRole("button", { name: /^\d+ more$/u })).toHaveCount(0);
    await expect(shell.chat(page), "no chat opens: the welcome chat stays").toHaveAttribute("aria-label", "Mercbot");
    expect((await api.get("/chats?hidden=1")).chats.map((chat: { id: string }) => String(chat.id)).sort(), "they make no chats")
      .toEqual([String(welcome.id), everyone].sort());
    expect((await api.get("/chats?archived=only")).chats, "not even archived ones").toEqual([]);
    await shell.chatRow(page, "Mercbot").click();
    await expect(shell.chat(page).getByText("Your home's new bots are here: Restock, Rota and Payroll. Start a chat with one of them whenever you like."))
      .toBeVisible();
    const templates = await knex("home_templates").where({ workspace_id: homeId }).orderBy("tag").select("id", "tag");
    expect(templates.map((row) => row.tag)).toEqual(["payroll", "rota"]);
    const onThem = await knex("bots").where({ workspace_id: homeId }).whereIn("home_template_id", templates.map((row) => row.id)).count("* as n").first();
    expect(Number(onThem?.n)).toBe(2);
  } finally {
    if (homeId) await removeHome(knex, homeId, { page });
    await knex.destroy();
  }
});

test("in a home with Restock, Add bots asks what's missing, and its suggestion shows Restock already there, unticked", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  let homeId = "";
  try {
    const home = await shopHome(page, knex);
    homeId = home.homeId;
    // Restock, from the library, as Add bots adds it.
    const { added } = await home.api.post("/bots/batch", { bots: [{ library: "shop-stock-keeper" }] });
    expect(added).toHaveLength(1);
    await openShell(page, `?chat=${home.welcome.id}`, home.path);

    const again = await openAddBots(page);
    await expect(again.getByRole("textbox", { name: "Describe what you need" })).toHaveAttribute("placeholder", "What's missing? For example, help with payroll");
    await again.getByRole("textbox", { name: "Describe what you need" }).fill("stock and reviews");
    await again.getByRole("button", { name: "Suggest bots" }).click();
    const there = again.getByRole("checkbox", { name: "Restock, already in this home" });
    await expect(there).toBeDisabled();
    await expect(there).not.toBeChecked();
    await expect(again.getByRole("checkbox", { name: "Add Kindly" })).toBeChecked();
    await expect(again.getByRole("button", { name: "Add 1 bot" })).toBeEnabled();
    await addBotsShots(page, testInfo, "suggested-bots-more");
  } finally {
    if (homeId) await removeHome(knex, homeId, { page });
    await knex.destroy();
  }
});
