import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { HOME, botNamed, connectTestDb, deleteBot, directChat, expect, holdDraftReads, homeApi, homeWithBen, makeBot, openShell, seedMessage, shell, test, textContrast, type Page, keepShot } from "./harness";
import type { FrameLocator } from "@playwright/test";
import { homeAdditions } from "../support/homeAdditions.mjs";

// Apps (D-35), on the Test Preview target only: its fixtures give the owner's home a Contacts table
// (Ana Ruiz, Ben Okafor, Carla Mendes), a bot called Otto, a published Contacts app pinned in the
// sidebar (list with "Ask Otto", edit, a Stages chart, a public contact form), and a draft that adds
// a Notes column. The test target's AI is the stand-in model, so Otto's replies only say so. A button's task for a bot
// runs in the presser's direct chat with it; Ask Builder opens the app's own chat with the home's Builder (D-41, D-112).
// Run with: vibe64-helper playwright --target test-app test tests/e2e/apps.spec.ts
// The tests run in order and change that data (the last removes the Notes field), so each run
// needs a fresh start of the target.
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
test.describe.configure({ mode: "serial" });

const snackbar = (page: Page) => page.locator(".v-snackbar__content");

/**
 * The app's main list as shown, each item with the heading of its group: [heading, the item's text up to its first
 * line's end], in order.
 */
const groupsOf = (app: FrameLocator) => app.getByRole("main").locator(".app-list__heading, .app-list__item").evaluateAll((entries) => {
  let heading = "";
  const items: string[][] = [];
  for (const entry of entries) {
    const text = (entry as HTMLElement).innerText.trim();
    if (entry.classList.contains("app-list__heading")) heading = text;
    else items.push([heading, entry.querySelector(".v-list-item-title")?.textContent?.trim() ?? text]);
  }
  return items;
});

/** What's said in a chat, newest page (GET /chats/:id/messages); while it can't be read, its refusal, for the failure. */
async function chatText(page: Page, chatId: string) {
  const response = await page.request.get(`/api${HOME}/chats/${chatId}/messages`);
  if (!response.ok()) return `${response.status()} ${await response.text()}`;
  const { messages } = await response.json();
  return messages.map((message: { body?: { text?: string } }) => message.body?.text || "").join("\n");
}

async function contacts(page: Page) {
  const response = await page.request.get(`/api${HOME}/app-data/tables/contacts/records?size=50`);
  expect(response.ok()).toBe(true);
  const { table, records } = await response.json();
  const field = (key: string) => table.fields.find((entry: { key: string }) => entry.key === key).id;
  return records.map((record: Record<string, unknown>) => ({ name: record[field("name")], stage: record[field("stage")], notes: record[field("notes")] }));
}

test("a pinned app opens, a record is edited, and Activity shows the change", async ({ page }) => {
  await openShell(page);
  // The sidebar's app opens on its own screen above the bar (D-202); its address opened as a page is where it's edited.
  await shell.appRow(page, "Contacts").click();
  await expect(page.frameLocator('[data-testid="switcher-frame-contacts"]').getByText("Ben Okafor").first()).toBeVisible();
  await page.goto(`${HOME}/apps/contacts`);
  await expect(page).toHaveURL(/\/apps\/contacts/u);
  await expect(page.locator("thead th:not(.app-actions-column)")).toHaveText(["Name", "Email", "Stage", "Visits", "Spent"]);

  await page.getByRole("row", { name: /Ben Okafor/u }).click();
  await page.locator(".v-select", { has: page.getByRole("combobox", { name: "Stage" }) }).click();
  await page.locator(".v-overlay--active .v-list-item").filter({ hasText: "Active" }).click();
  await page.locator(".app-form").getByRole("button", { name: "Save" }).click();
  await expect(snackbar(page)).toHaveText("Saved Ben Okafor");
  await expect(page.getByRole("row", { name: /Ben Okafor/u })).toContainText("Active");

  await page.goto(`${HOME}/apps?tab=activity`);
  const change = page.locator(".v-card").filter({ hasText: "Stage: New → Active" });
  await expect(change).toContainText("changed Contacts #");
  await expect(change).toContainText("Contacts › edit");
});

// Practice data (D-71): a draft's preview reads and writes a copy of the live records, so Save works there and the
// live app never sees it; Reset starts again, and Publish (from the banner here, from the Builder's card below) leaves
// the copy behind. The API guard fails either test on any answer of 400 or more.

test.describe("a draft", () => {
  // On a wide window a record opens beside its list (D-170); Reset starts that list again too, never leaving it on the
  // copy Reset cleared.
  test("Reset starts again the list beside an open record, as well as the record", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${HOME}/apps/contacts?version=draft`);
    const banner = page.locator(".app-frame__draft");
    await expect(banner).toContainText("Practice data");
    await page.getByRole("row", { name: /Ana Ruiz/u }).click();
    const list = page.getByTestId("app-list-pane");
    await expect(list.getByRole("row", { name: /Ana Ruiz/u })).toBeVisible();
    await page.getByRole("textbox", { name: "Notes" }).fill("Beside the record");
    await page.locator(".app-form").getByRole("button", { name: "Save" }).click();
    await expect(snackbar(page)).toHaveText("Saved Ana Ruiz");
    // Open again: the list beside it shows the saved note.
    await page.getByRole("row", { name: /Ana Ruiz/u }).first().click();
    await expect(list.getByRole("row", { name: /Ana Ruiz/u })).toContainText("Beside the record");

    await banner.getByRole("button", { name: "Reset" }).click();
    await expect(snackbar(page)).toHaveText("Practice data reset: it's a fresh copy of the live records.");
    await expect(list.getByRole("row", { name: /Ana Ruiz/u })).toBeVisible();
    await expect(list.getByRole("row", { name: /Ana Ruiz/u })).not.toContainText("Beside the record");
  });

  test("a draft preview works on practice data: Save shows in the list, Reset starts again, and Publish leaves it behind", async ({ page }) => {
    await page.goto(`${HOME}/apps/contacts?version=draft`);
    const banner = page.locator(".app-frame__draft");
    await expect(banner).toContainText("Practice data: changes here are thrown away when you publish.");
    await expect(page.locator("thead th:not(.app-actions-column)")).toHaveText(["Name", "Email", "Stage", "Visits", "Spent", "Notes"]);
    const row = (name: string) => page.getByRole("row", { name: new RegExp(name, "u") });

    // Save works on the copy: the draft's list shows the change, the live records don't have it.
    await row("Ana Ruiz").click();
    await page.getByRole("textbox", { name: "Notes" }).fill("Written in the draft");
    await page.locator(".app-form").getByRole("button", { name: "Save" }).click();
    await expect(snackbar(page)).toHaveText("Saved Ana Ruiz");
    await expect(row("Ana Ruiz")).toContainText("Written in the draft");
    expect((await contacts(page)).find((record: { name: string }) => record.name === "Ana Ruiz").notes).toBeNull();

    // A new record through the draft's own form shows in the draft's list only.
    await page.goto(`${HOME}/apps/contacts/contact?version=draft`);
    await page.getByRole("textbox", { name: /Name/u }).fill("Pia Practice");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Thanks, we'll be in touch.")).toBeVisible();
    await page.goto(`${HOME}/apps/contacts?version=draft`);
    await expect(row("Pia Practice")).toBeVisible();
    expect((await contacts(page)).map((record: { name: string }) => record.name)).not.toContain("Pia Practice");

    // A hand-off to a bot is only reported.
    await row("Ben Okafor").getByRole("button", { name: "Ask Otto" }).click();
    await expect(snackbar(page)).toHaveText("Practice data: nothing was sent. Once published, this would ask Otto.");

    // Reset: a fresh copy of the live records. The draft's reads still on their way when it's pressed are dropped.
    const readsAtReset = await holdDraftReads(page, `**/api${HOME}/apps/contacts/query`);
    await page.reload();
    await expect(banner).toContainText("Practice data");
    await expect.poll(() => readsAtReset.held(), "the draft's reads are on their way").toBeGreaterThan(0);
    readsAtReset.stopHolding();
    await banner.getByRole("button", { name: "Reset" }).click();
    await expect(snackbar(page)).toHaveText("Practice data reset: it's a fresh copy of the live records.");
    expect(await readsAtReset.release(), "reads of the old copy the page still waited for").toBe(0);
    await expect(row("Pia Practice")).toHaveCount(0);
    await expect(row("Ana Ruiz")).not.toContainText("Written in the draft");

    // One more practice record, then Publish from the banner: the live app has the new column, not the record.
    await page.goto(`${HOME}/apps/contacts/contact?version=draft`);
    await page.getByRole("textbox", { name: /Name/u }).fill("Pia Practice");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Thanks, we'll be in touch.")).toBeVisible();
    await page.goto(`${HOME}/apps/contacts?version=draft`);
    await expect(row("Pia Practice")).toBeVisible();
    // Publish, with the draft's reads still on their way: the page drops them.
    const readsAtPublish = await holdDraftReads(page, `**/api${HOME}/apps/contacts/query`);
    await page.reload();
    await expect(banner).toContainText("Practice data");
    await expect.poll(() => readsAtPublish.held(), "the draft's reads are on their way").toBeGreaterThan(0);
    readsAtPublish.stopHolding();
    await banner.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
    expect(await readsAtPublish.release(), "reads of the draft the page still waited for").toBe(0);
    await page.goto(`${HOME}/apps/contacts`);
    await expect(page.locator("thead th:not(.app-actions-column)")).toHaveText(["Name", "Email", "Stage", "Visits", "Spent", "Notes"]);
    await expect(row("Ana Ruiz")).toBeVisible();
    await expect(row("Pia Practice")).toHaveCount(0);
    expect((await contacts(page)).map((record: { name: string }) => record.name)).not.toContain("Pia Practice");
    const knex = connectTestDb();
    try {
      const copies = knex("app_practices").whereIn("app_id", knex("apps").select("id").where({ slug: "contacts" }));
      expect(Number((await copies.count("* as n").first()).n), "publishing cleared the copy").toBe(0);
    } finally {
      await knex.destroy();
    }
  });

  test("the Builder's draft card publishes the draft from the chat", async ({ page }) => {
    const knex = connectTestDb();
    // The Stock app, with what its install brought, and the bot are taken away when the test ends
    // (tests/support/homeAdditions.mjs).
    const additions = await homeAdditions(knex);
    try {
      // A copy of its own whatever ran before: a template makes one app in a home, and another only when asked (again).
      // Installed, it is published at once (D-293): the Builder's change is a draft of its own, as app_save_draft saves one.
      const { app } = await (await homeApi(page)).post("/apps-templates/stock/install", { again: true });
      const { workspace_id: appHome, live_version_id: liveId } = await knex("apps").where({ id: app.id }).first();
      const live = await knex("app_versions").where({ id: liveId }).first("definition");
      const [{ id: versionId }] = await knex("app_versions").insert({ app_id: app.id, workspace_id: appHome, definition: live.definition, summary: "Tracks what's in stock" }).returning("id");
      await knex("apps").where({ id: app.id }).update({ draft_version_id: versionId });
      const name = `Builder ${Date.now().toString(36)}`;
      // The card the Builder posts after app_save_draft, in the person's direct chat with it, past its greeting.
      const bot = await makeBot(page, name);
      const { workspace_id: homeId } = await knex("conversations").where({ id: bot.chatId }).first();
      await seedMessage(knex, { homeId, chatId: bot.chatId, kind: "app_draft", botId: bot.id, body: { slug: app.slug, name: app.name, summary: "Tracks what's in stock", versionId: String(versionId) } });

      await openShell(page);
      await shell.chatRow(page, name).click();
      const card = shell.chat(page).getByRole("region", { name: `Draft of ${app.name}` });
      await expect(card).toContainText("Try it in Preview on practice data, then press Publish to start using it.");
      await expect(card.getByRole("button", { name: "Preview" })).toBeVisible();
      await card.getByRole("button", { name: "Publish" }).click();
      await expect(card).toContainText("Published as version 2.");
      await expect(card.getByRole("button", { name: "Publish" })).toHaveCount(0);
      const published = await knex("apps").where({ id: app.id }).first();
      expect([published.draft_version_id, published.live_version_id === null]).toEqual([null, false]);
      await page.goto(`${HOME}/apps/${app.slug}`);
      await expect(page.getByRole("button", { name: "Add an item" })).toBeVisible();
      await expect(page.locator(".app-frame__draft")).toHaveCount(0);
    } finally {
      const { bots, chats } = await additions.made(knex);
      for (const id of bots) await deleteBot(page, id);
      for (const id of chats) await (await homeApi(page)).del(`/chats/${id}`);
      await additions.remove(knex);
      await knex.destroy();
    }
  });
});

test("the Data tab imports a CSV file (all rows or none) and exports it again", async ({ page }, testInfo) => {
  const tag = randomUUID().slice(0, 8);
  const bad = testInfo.outputPath("bad.csv");
  const good = testInfo.outputPath("good.csv");
  await writeFile(bad, `Name,Stage,Shoe size\nDana ${tag},New,42\nEli ${tag},Maybe,43\n`);
  await writeFile(good, `Name,Email,Stage\nDana ${tag},dana@example.test,New\nEli ${tag},,Won\n`);
  await page.goto(`${HOME}/apps/data/contacts`);
  const before = (await contacts(page)).length;

  await page.getByRole("button", { name: "Import" }).click();
  const dialog = page.getByTestId("apps-table-import");
  await expect(dialog).toContainText("Import into Contacts");
  await dialog.locator("input[type=file]").setInputFiles(bad);
  await expect(dialog).toContainText("Not used (no field with that name): Shoe size.");
  await dialog.getByRole("button", { name: "Import 2 records" }).click();
  await expect(dialog).toContainText("Row 3: Stage: must be one of: New, Active, Won.");
  expect((await contacts(page)).length).toBe(before);

  await dialog.locator("input[type=file]").setInputFiles(good);
  await dialog.getByRole("button", { name: "Import 2 records" }).click();
  await expect(snackbar(page)).toHaveText("Imported 2 records.");
  await expect(page.getByRole("row", { name: new RegExp(`Eli ${tag}`, "u") })).toContainText("Won");
  expect((await contacts(page)).length).toBe(before + 2);

  await page.getByRole("button", { name: "Export" }).click();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByText("CSV (.csv)").click()]);
  expect(download.suggestedFilename()).toBe("contacts.csv");
  const csv = await readFile(await download.path(), "utf8");
  expect(csv).toContain("Name,Email,Stage,Notes");
  expect(csv).toContain(`Dana ${tag},dana@example.test,New,`);
});

test("removing a field asks first, then takes it out of the table and the app", async ({ page }) => {
  await page.goto(`${HOME}/apps/data/contacts`);
  await page.getByRole("button", { name: "Fields" }).click();
  // Each field is its name over its type in words (UX pass): Notes, a text field.
  await page.locator(".v-list-item").filter({ hasText: /^\s*Notes\s*Text\s*Remove…\s*$/u }).getByRole("button", { name: "Remove…" }).click();
  await expect(page.getByText("Remove Notes from Contacts?")).toBeVisible();
  await expect(page.locator(".v-dialog")).toContainText("Contacts");
  await page.getByRole("button", { name: "Remove everywhere" }).click();
  await expect(snackbar(page)).toHaveText("Field removed.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: "Notes" })).toHaveCount(0);

  await page.goto(`${HOME}/apps/contacts`);
  await expect(page.locator("thead th:not(.app-actions-column)")).toHaveText(["Name", "Email", "Stage", "Visits", "Spent"]);
});

test("a chart shows the totals of a query", async ({ page }, testInfo) => {
  // The chart draws its bars at once rather than growing them in, so the screenshot shows them.
  await page.emulateMedia({ reducedMotion: "reduce" });
  // How many contacts are at each stage, as "<stage> <count>", from the records the tests before this one left.
  const counts = new Map<string, number>();
  for (const { stage } of await contacts(page)) counts.set(stage ?? "(none)", (counts.get(stage ?? "(none)") ?? 0) + 1);
  await page.goto(`${HOME}/apps/contacts/stages`);
  const chart = page.locator(".app-chart");
  await expect(chart.locator("canvas")).toBeVisible();
  await expect(chart).toHaveAttribute("aria-label", /^Bar chart of People by stage: /u);
  // The bars come most first (dataGate.js totals); stages with as many contacts may come either way round.
  const label = String(await chart.getAttribute("aria-label")).replace(/^Bar chart of People by stage: /u, "");
  expect(label.split(", ").sort()).toEqual([...counts].map(([stage, count]) => `${stage} ${count}`).sort());
  await keepShot(page, testInfo.outputPath("chart.png"));
});

test("a button hands a task to a bot, which works on it in the presser's direct chat with it", async ({ page }) => {
  await page.goto(`${HOME}/apps/contacts`);
  await page.getByRole("row", { name: /Carla Mendes/u }).getByRole("button", { name: "Ask Otto" }).click();
  await expect(snackbar(page)).toHaveText("Sent to Otto");
  // The person's one direct chat with Otto: asking for it finds the one the task went to.
  const chat = await directChat(page, String((await botNamed(page, "Otto")).id));
  await expect.poll(() => chatText(page, String(chat.id)))
    .toMatch(/Task from Contacts[\s\S]*runs on a stand-in model, which only plays the bot templates/u);
});

test("the home's look applies to its apps", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps?tab=look`);
  await page.locator('button[aria-label="Use #0B7A5B"]').click();
  await page.locator(".apps-look__form").getByRole("button", { name: "Save" }).click();
  await expect(snackbar(page)).toHaveText("Saved. Every app in this home uses the new look.");
  await page.goto(`${HOME}/apps/contacts`);
  const themed = page.locator(".v-theme--app-light-0b7a5b-soft").first();
  await expect(themed).toBeVisible();
  // Its primary colour is Material 3's light primary tone of the look's colour (the whole scheme is made from that one
  // colour); Vuetify's theme variable is its red, green and blue.
  expect(await themed.evaluate((element) => getComputedStyle(element).getPropertyValue("--v-theme-primary").trim())).toBe("27,107,81");
  await keepShot(page, testInfo.outputPath("themed-app.png"));
});


// In a home of the test's own, removed afterwards even when it fails: the template's sample contacts (Ana Ruiz, Ben
// Okafor) go into the home's shared Contacts, which in the fixtures' home already has people of those names that the
// files after this one, in the same Test Preview, look up by name.
test("a template installs ready to use, pinned when the person says so", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  try {
    await page.goto(`${home.path}/apps?tab=templates`);
    const crm = page.locator('[data-template="crm"]');
    await expect(crm).toContainText("CRM");
    // Every template of the catalogue (D-141), Contacts and To-dos among them (D-130).
    const api = await homeApi(page, home.path);
    const { templates } = await api.get("/apps-templates");
    expect(templates.length).toBeGreaterThan(8);
    await expect(page.locator("[data-template]")).toHaveCount(templates.length);
    await keepShot(page, testInfo.outputPath("templates.png"));
    const pinnedBefore = (await api.get("/apps")).pins;
    await crm.getByRole("button", { name: "With sample data" }).click();
    // It's published at once (D-293), and the home is asked whether to pin it before it opens.
    const offer = page.getByRole("dialog", { name: "Pin CRM to the sidebar?" });
    await expect(offer).toContainText("Pinned apps stay at the top of everyone's Apps in this home, so it's always one tap away.");
    await keepShot(page, testInfo.outputPath("pin-offer.png"));
    await offer.getByRole("button", { name: "Pin" }).click();
    await expect(offer).toHaveCount(0);
    // Live, on its own screen above the bar (D-202), ready to use: no draft to preview or publish.
    const frame = page.locator('[data-testid^="switcher-frame-crm"]');
    await expect(frame).toHaveAttribute("src", /\/apps\/crm[^/?]*\?in=panel&/u);
    const app = frame.contentFrame();
    await expect(app.locator(".v-snackbar__content")).toHaveText("CRM is installed and ready, with its bot, Rapport.");
    await expect(app.locator(".app-frame__draft")).toHaveCount(0);
    await expect(app.getByRole("button", { name: "Publish" })).toHaveCount(0);
    const { apps, pins } = await api.get("/apps");
    const installed = apps.find((one: { templateKey: string }) => one.templateKey === "crm");
    expect(pins).toEqual([...pinnedBefore, installed.id]);
    // Deals: the sample's two, each under its stage, and what each stage is worth beside them.
    await app.getByRole("link", { name: "Deals" }).first().click();
    await expect.poll(() => groupsOf(app)).toEqual([["Proposal", "Website refresh"], ["Won", "Support plan"]]);
    await expect.poll(async () => (await app.getByRole("complementary", { name: "By stage" }).innerText()).replace(/\s+/gu, " ").trim())
      .toBe("Worth, by stage Proposal · 1 4,800.00 Won · 1 1,200.00");
    // The pipeline is each contact's stage, kept in the contacts' CRM extension (D-130); the sample puts its contacts
    // in it.
    await app.getByRole("link", { name: "Pipeline" }).first().click();
    await expect.poll(() => groupsOf(app)).toEqual([["Customer", "Ben Okafor"], ["Qualified", "Ana Ruiz"]]);
    const chart = app.getByRole("img", { name: /^Bar chart of Worth, by stage: /u });
    await expect(chart).toBeVisible();
    expect((await chart.getAttribute("aria-label"))!.replace(/^[^:]*: /u, "").split(", ").sort()).toEqual(["Customer 1,200.00", "Qualified 4,800.00"]);
  } finally {
    await home.remove();
    // Its records are AnyAPI's tenant ws:<home>, and each draft's practice copy ws:<home>:p:<copy>, not the home's
    // rows, so they don't go with it.
    for (const table of ["any_links", "any_records", "any_resource_configs"]) {
      await knex(table).where({ tenant_id: `ws:${home.homeId}` }).orWhereLike("tenant_id", `ws:${home.homeId}:p:%`).del();
    }
    await knex.destroy();
  }
});

test("scripts: a formula function, data worked out by a script, a button and a rule", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps/leads`);
  const dora = page.getByRole("row", { name: /Dora Lee/u }).first();
  await expect(dora).toContainText("A"); // grade(91), worked out in the browser's sandbox
  await expect(page.getByRole("row", { name: /Eli Park/u }).first()).toContainText("B");
  await expect(page.getByRole("row", { name: /Fay Moss/u }).first()).toContainText("C");
  const top = page.locator(".app-node[data-app-type='table']").nth(1);
  await expect(top.getByRole("row")).toHaveCount(4); // the header and three leads, best first
  await expect(top.getByRole("row").nth(1)).toContainText("Dora Lee");
  await expect(top.getByRole("row").nth(3)).toContainText("Eli Park");
  await page.getByRole("row", { name: /Fay Moss/u }).first().getByRole("button", { name: "Promote" }).click();
  await expect(snackbar(page)).toHaveText("Promoted Fay Moss");
  await expect(page.getByRole("row", { name: /Fay Moss/u }).first()).toContainText("Won");
  await keepShot(page, testInfo.outputPath("scripts-app.png"));

  // The rule refuses a score over 100, wherever the change comes from, and fills in references.
  const tableResponse = await page.request.get(`/api${HOME}/app-data/tables/leads/records?size=50`);
  const { table, records } = await tableResponse.json();
  const field = (key: string) => table.fields.find((entry: { key: string }) => entry.key === key).id;
  const fay = records.find((record: Record<string, unknown>) => record[field("name")] === "Fay Moss");
  expect(fay[field("ref")]).toBe("L-FAY"); // the button's change went through the rule
  const { csrfToken } = await (await page.request.get("/api/session")).json();
  const refused = await page.request.patch(`/api${HOME}/app-data/tables/leads/records/${fay.id}`, { headers: { "csrf-token": csrfToken }, data: { values: { score: 150 } } });
  expect(refused.status()).toBe(400);
  expect((await refused.json()).error).toBe("A score is at most 100.");

  // The Logic tab: each script in plain words, its code and its runs.
  await page.getByRole("button", { name: "App details" }).click();
  await page.getByRole("tab", { name: "Logic" }).click();
  await expect(page.locator(".app-logic .v-expansion-panel")).toHaveCount(4);
  const promote = page.locator(".app-logic .v-expansion-panel", { hasText: "Marks a lead as won" });
  await promote.click();
  await expect(promote.locator("pre")).toContainText("records.update('leads'");
  // The selected view's label reads clearly (it was drawn in its segment's own colour, so it looked blank).
  const code = promote.getByRole("button", { name: "Code" });
  await expect(code).toHaveClass(/v-btn--active/u);
  await expect.poll(() => textContrast(code)).toBeGreaterThanOrEqual(4.5);
  const runs = promote.getByRole("button", { name: /Runs/u });
  await runs.click();
  await expect(runs).toHaveClass(/v-btn--active/u);
  await expect.poll(() => textContrast(runs)).toBeGreaterThanOrEqual(4.5);
  await expect(promote).toContainText("OK");
  // An owner can switch a script off at once, and back on.
  await promote.getByRole("button", { name: "Turn off" }).click();
  await expect(promote.getByText("Off", { exact: true })).toBeVisible();
  await promote.getByRole("button", { name: "Turn on" }).click();
  await expect(promote.getByText("Off", { exact: true })).toHaveCount(0);
  await keepShot(page, testInfo.outputPath("logic-tab.png"));

  // The Scripts tab: every script of the home, grouped by app, each app opened to list its scripts, each with its key, its
  // kind and its last run (D-202), and the addresses scripts may call.
  await page.goto(`${HOME}/apps?tab=scripts`);
  await page.getByRole("button", { name: "Leads 4 scripts" }).click();
  const promoteRow = page.getByRole("main").getByRole("list", { name: "Scripts of Leads" }).getByRole("listitem").filter({ hasText: "Marks a lead as won" });
  await expect(promoteRow.getByRole("code")).toHaveText("promote");
  // What it does, its key, its kind and its last run's result, then how long ago that was.
  await expect(promoteRow).toHaveText(/^Marks a lead as won\s*promote\s*Button\s*OK · /u);
  await page.getByRole("button", { name: "Add an address" }).click();
  await page.getByLabel("Address (e.g. https://api.example.com)").fill("https://api.example.com");
  await page.getByRole("button", { name: "Add a secret header" }).click();
  await page.getByLabel("Header").fill("X-Api-Key");
  await page.getByLabel("Secret value").fill("not-a-real-key");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(snackbar(page)).toHaveText("Saved. Scripts can call these addresses.");
  await expect(page.getByLabel("Secret kept (type to replace)")).toHaveValue("");
  await keepShot(page, testInfo.outputPath("scripts-tab.png"));
});

test("Ask Builder opens the app's own chat with the home's Builder, the same one every time", async ({ page }, testInfo) => {
  const api = await homeApi(page);
  const otto = await botNamed(page, "Otto");
  await api.put("/apps/builder", { botId: otto.id });

  // The app's chat (D-41): Public, named after the app, with the Builder and the person who asked, and a first line
  // saying where they asked from in its composer.
  await page.goto(`${HOME}/apps/contacts`);
  await page.getByRole("button", { name: "Ask Builder" }).click();
  await expect(page).toHaveURL(/[?&]chat=\d+/u);
  const chatId = new URL(page.url()).searchParams.get("chat");
  const { chat } = await api.get(`/chats/${chatId}`);
  expect([chat.title, chat.kind, chat.directBotId, Boolean(chat.appId), chat.people.length]).toEqual(["Contacts", "public", null, true, 1]);
  expect(chat.bots.map((bot: { botId: string }) => String(bot.botId))).toEqual([String(otto.id)]);
  await expect(shell.chat(page).getByRole("button", { name: "Contacts details" })).toContainText("Public");
  await expect(shell.composer(page)).toHaveValue(/^About the app "Contacts", its .+ screen: $/u);
  await keepShot(page, testInfo.outputPath("app-chat.png"));

  // The second time the same chat opens, and the home still has one chat for the app.
  await page.goto(`${HOME}/apps/contacts`);
  await page.getByRole("button", { name: "Ask Builder" }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${chatId}(&|$)`, "u"));
  await expect(shell.chat(page).getByRole("button", { name: "Contacts details" })).toBeVisible();
  const { chats } = await api.get("/chats");
  expect(chats.filter((entry: { appId: string | null }) => entry.appId === chat.appId)).toHaveLength(1);
});

test("an app's own CSS restyles its area, and only its area", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps/leads`);
  const area = page.locator("[data-app-style]");
  // The theme's roles it uses, as the area has them.
  const role = (name: string) => area.evaluate((element, variable) => `rgb(${getComputedStyle(element).getPropertyValue(variable).trim().split(/\s*,\s*/u).join(", ")})`, name);
  const tint = await role("--v-theme-primary-container");
  await expect(area).toHaveCSS("background-color", tint);
  // A title text part carries its size's name, app-text--title, which the app's CSS targets.
  await expect(page.locator(".x-banner .app-text--title")).toHaveCSS("color", await role("--v-theme-error"));
  await expect(page.locator(".x-banner .app-text--title")).toHaveCSS("text-transform", "uppercase");
  await expect(page.locator(".app-frame__bar")).not.toHaveCSS("background-color", tint);
  await expect(area).toHaveCSS("contain", "paint");
  await keepShot(page, testInfo.outputPath("styled-app.png"));
});

test("a calculated total shows in the list, the totals and the form, follows an edit, and a named formula shows with it", async ({ page }, testInfo) => {
  // The Orders fixture: total = price × quantity (D-78), worked out on every read; "With VAT" is the app's named formula.
  await page.goto(`${HOME}/apps/orders`);
  const mug = page.getByRole("row", { name: /Mug/u }).first();
  await expect(mug).toContainText("50.00");
  await expect(mug).toContainText("60.00");
  const totals = page.locator(".app-node--totals");
  await expect(totals).toContainText("250.00");
  await expect(totals).toContainText("300.00"); // the grand total, summed from the records' worked-out totals
  await keepShot(page, testInfo.outputPath("orders-list.png"));

  // The edit form shows the total read-only, works it out as the person types, and never sends it.
  await mug.click();
  await expect(page.locator(".app-node--text")).toContainText("Mug: 60.00 with VAT");
  const total = page.getByTestId("app-form-calculated");
  await expect(total.locator("input")).toHaveValue("50.00");
  await expect(total).toContainText("Calculated");
  await expect(total.locator("input")).toHaveAttribute("readonly", "");
  await page.locator(".app-form").getByLabel("Quantity").fill("6");
  await expect(total.locator("input")).toHaveValue("75.00");
  await keepShot(page, testInfo.outputPath("orders-form.png"));
  await page.locator(".app-form").getByRole("button", { name: "Save" }).click();
  await expect(snackbar(page)).toHaveText("Saved Mug");
  await expect(page.getByRole("row", { name: /Mug/u }).first()).toContainText("75.00");
  await expect(totals).toContainText("325.00");

  // The Data tab: the total is a column that can't be sorted, which a line says, and a new record's dialog works it
  // out too.
  await page.goto(`${HOME}/apps/data/orders`);
  await expect(page.getByRole("row", { name: /Mug/u })).toContainText("75.00");
  await expect(page.getByRole("columnheader", { name: "Total" })).not.toHaveClass(/sortable/u);
  await expect(page.getByRole("columnheader", { name: "Price" })).toHaveClass(/sortable/u);
  await expect(page.getByTestId("apps-table-calculated-note")).toHaveText("Search and sorting leave out Total: it's calculated each time a record is shown, not stored.");
  await page.getByRole("button", { name: "New record" }).click();
  const dialog = page.locator(".v-overlay--active .mb-dialog-frame");
  await dialog.getByLabel("Item *").fill("Pen");
  await dialog.getByLabel("Price").fill("3");
  await dialog.getByLabel("Quantity").fill("2");
  await expect(dialog.getByLabel("Total")).toHaveValue("6.00");
  await expect(dialog).toContainText("Calculated: =price * quantity");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Pen/u })).toContainText("6.00");
  await keepShot(page, testInfo.outputPath("orders-data.png"));

  // Fields says what a calculated field can't do: group a list, or filter or sort one unless it's arithmetic. Removing a field the total is worked out
  // from lists the apps using it and warns about the total too.
  await page.getByRole("button", { name: "Fields" }).click();
  await expect(page.getByTestId("apps-fields-calculated-note")).toContainText("Calculated fields aren't stored, so lists can't group by them, and filter or sort by one only when it's a number worked out by adding, subtracting, multiplying or dividing number fields.");
  await page.locator(".v-list-item").filter({ hasText: /^\s*Quantity\s*Number\s*Remove…\s*$/u }).getByRole("button", { name: "Remove…" }).click();
  const removal = page.locator(".field-removal");
  await expect(removal).toContainText("Remove Quantity from Orders?");
  // Where the field is used, by screen and in plain words (UX pass), never screen keys or the Builder's "part".
  await expect(removal.locator("li")).toHaveText(["Orders: on Edit, a box in a form; on List, a column"]);
  await expect(removal).toContainText("Total is worked out from it, and will show “—” until the Builder changes its formula.");
  await removal.getByRole("button", { name: "Keep it" }).click();
  await expect(page.getByText("Fields of Orders")).toBeVisible();
});

test("on a phone the Data tab's buttons all fit, New record included", async ({ page }, testInfo) => {
  // The bar wraps onto a second line instead of pushing New record past the screen's edge.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HOME}/apps/data/orders`);
  await expect(page.getByRole("row", { name: /Mug/u })).toBeVisible();
  for (const name of ["Fields", "Import", "Export", "New record"]) await expect(page.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "New record" }).click();
  await expect(page.locator(".v-overlay--active .mb-dialog-frame").getByLabel("Item *")).toBeVisible();
  await keepShot(page, testInfo.outputPath("data-tab-phone.png"));
});
