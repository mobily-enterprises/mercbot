import { readdirSync, readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { HOME, PRACTICE_BANNER, botNamed, cleanupAfterEach, connectTestDb, deleteBot, directChat, expect, holdDraftReads, homeApi, homeWithBen, keepHome, makeBot, openShell, practiceBanner, seedMessage, shell, test, textContrast, type Page, keepShot } from "./harness";
import type { FrameLocator } from "@playwright/test";
import { homeAdditions } from "../support/homeAdditions.mjs";

// Apps (D-35), on the Test Preview target only: its fixtures give the owner's home a Contacts table
// (Ana Ruiz, Ben Okafor, Carla Mendes), a bot called Otto, a published Contacts app pinned in the
// sidebar (list with "Ask Otto", edit, a Stages chart, a public contact form), and a draft that adds
// a Notes column. The test target's AI is the stand-in model, so Otto's replies only say so. A button's task for a bot
// runs in the presser's direct chat with it; Ask the Builder opens the app's own chat with the home's Builder (D-41, D-112).
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/apps.spec.ts
// Each test changes that data (a record edited, the draft published, the Notes field removed, records imported, the
// home's look and Builder chosen, a script run and its address added) on the fixtures' home as it was before the test,
// once its first open has made what it makes (To-dos, Calendar and Planner), which is put back after it (keepHome), so
// each test starts from the same home, runs alone, and the files after this one on the same Test Preview find the home as
// every other file does, which each test checks. A test tagged READS only opens and reads the fixtures' home, so it keeps
// no copy of it to put back.
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

/** The tag of a test that changes nothing in the fixtures' home, so it needs no copy to put back. */
const READS = { tag: "@reads" };
let knexOfHome: ReturnType<typeof connectTestDb> | null = null;
let fixturesHome: Awaited<ReturnType<typeof keepHome>> | null = null;
test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.tags.includes(READS.tag)) return;
  knexOfHome = connectTestDb();
  fixturesHome = await keepHome(page, knexOfHome, HOME.slice("/w/".length));
});
test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.tags.includes(READS.tag)) return;
  try {
    // Away from the home first, so the page reads nothing of it while it's put back.
    if (!page.isClosed() && page.url() !== "about:blank") await page.goto("about:blank").catch(() => null);
    // Put back until nothing differs: a script's run is recorded just after the answer that ran it, so one may land
    // after a first restore.
    await expect.poll(async () => {
      await fixturesHome?.restore();
      return fixturesHome?.changes();
    }, { message: "the fixtures' home's tables that differ from before the test" }).toEqual([]);
  } finally {
    await knexOfHome?.destroy();
  }
});

/** What the page's snackbar says, found by `text` and checked whole. */
const notice = (page: Page | FrameLocator, text: string) => expect(page.getByRole("status").filter({ hasText: text })).toHaveText(text);

/** The app's table's column headings (the row buttons' column has none). */
const headings = (page: Page) => page.getByRole("columnheader", { name: /\S/u });

/** The bundled templates' keys, in the gallery's order (packages/apps/templates, by name: templates.js). */
const TEMPLATE_KEYS = (() => {
  const folder = new URL("../../packages/apps/templates/", import.meta.url);
  return readdirSync(folder).filter((name) => name.endsWith(".json"))
    .map((name) => JSON.parse(readFileSync(new URL(name, folder), "utf8")) as { key: string, name: string })
    .sort((a, b) => a.name.localeCompare(b.name)).map((template) => template.key);
})();

/** The stand-in model's reply to a bot on Mercbot's General helper, which it plays as no template (tools/standInModel.mjs). */
const STAND_IN_REPLY = "This copy runs on a stand-in model, which only plays the bot templates' first steps.";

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

/** What's said in a chat, newest page (GET /chats/:id/messages), each message's words; while it can't be read, its refusal, for the failure. */
async function chatText(page: Page, chatId: string) {
  const response = await page.request.get(`/api${HOME}/chats/${chatId}/messages`);
  if (!response.ok()) return [`${response.status()} ${await response.text()}`];
  const { messages } = await response.json();
  return messages.map((message: { body?: { text?: string } }) => message.body?.text || "").filter(Boolean) as string[];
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
  await expect(headings(page)).toHaveText(["Name", "Email", "Stage", "Visits", "Spent"]);

  await page.getByRole("row", { name: /Ben Okafor/u }).click();
  // Opened from the keyboard: the field over the select's input takes its clicks (Vuetify), and Enter opens it as a click does.
  await page.getByRole("combobox", { name: "Stage" }).press("Enter");
  await page.getByRole("option", { name: "Active", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await notice(page, "Saved Ben Okafor");
  await expect(page.getByRole("row", { name: /Ben Okafor/u })).toContainText("Active");

  await page.goto(`${HOME}/apps?tab=activity`);
  // A change, an item of the list of changes, by its words.
  const change = page.getByRole("list", { name: "Changes" }).getByRole("listitem").filter({ has: page.getByText("Stage: New → Active", { exact: true }) });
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
    const banner = practiceBanner(page);
    await expect(banner).toBeVisible();
    await page.getByRole("row", { name: /Ana Ruiz/u }).click();
    const list = page.getByTestId("app-list-pane");
    await expect(list.getByRole("row", { name: /Ana Ruiz/u })).toBeVisible();
    await page.getByRole("textbox", { name: "Notes" }).fill("Beside the record");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await notice(page, "Saved Ana Ruiz");
    // Open again: the list beside it shows the saved note.
    await page.getByRole("row", { name: /Ana Ruiz/u }).first().click();
    await expect(list.getByRole("row", { name: /Ana Ruiz/u })).toContainText("Beside the record");

    await banner.getByRole("button", { name: "Reset" }).click();
    await notice(page, "Practice data reset: it's a fresh copy of the live records.");
    await expect(list.getByRole("row", { name: /Ana Ruiz/u })).toBeVisible();
    await expect(list.getByRole("row", { name: /Ana Ruiz/u })).not.toContainText("Beside the record");
  });

  test("a draft preview works on practice data: Save shows in the list, Reset starts again, and Publish leaves it behind", async ({ page }) => {
    await page.goto(`${HOME}/apps/contacts?version=draft`);
    const banner = practiceBanner(page);
    await expect(banner).toContainText(PRACTICE_BANNER);
    await expect(headings(page)).toHaveText(["Name", "Email", "Stage", "Visits", "Spent", "Notes"]);
    const row = (name: string) => page.getByRole("row", { name: new RegExp(name, "u") });

    // Save works on the copy: the draft's list shows the change, the live records don't have it.
    await row("Ana Ruiz").click();
    await page.getByRole("textbox", { name: "Notes" }).fill("Written in the draft");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await notice(page, "Saved Ana Ruiz");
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
    await notice(page, "Practice data: nothing was sent. Once published, this would ask Otto.");

    // Reset: a fresh copy of the live records. The draft's reads still on their way when it's pressed are dropped.
    const readsAtReset = await holdDraftReads(page, `**/api${HOME}/apps/contacts/query`);
    await page.reload();
    await expect(banner).toBeVisible();
    await expect.poll(() => readsAtReset.held(), "the draft's reads are on their way").toBeGreaterThan(0);
    readsAtReset.stopHolding();
    await banner.getByRole("button", { name: "Reset" }).click();
    await notice(page, "Practice data reset: it's a fresh copy of the live records.");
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
    await expect(banner).toBeVisible();
    await expect.poll(() => readsAtPublish.held(), "the draft's reads are on their way").toBeGreaterThan(0);
    readsAtPublish.stopHolding();
    await banner.getByRole("button", { name: "Publish" }).click();
    await expect(page.getByRole("button", { name: "Publish" })).toHaveCount(0);
    expect(await readsAtPublish.release(), "reads of the draft the page still waited for").toBe(0);
    await page.goto(`${HOME}/apps/contacts`);
    await expect(headings(page)).toHaveText(["Name", "Email", "Stage", "Visits", "Spent", "Notes"]);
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
    cleanup.after(async () => {
      const { bots, chats } = await additions.made(knex);
      for (const id of bots) await deleteBot(page, id);
      for (const id of chats) await (await homeApi(page)).del(`/chats/${id}`);
      await additions.remove(knex);
      await knex.destroy();
    });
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
    await expect(practiceBanner(page)).toHaveCount(0);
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
  await notice(page, "Imported 2 records.");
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
  const fields = page.getByRole("dialog", { name: "Fields of Contacts" });
  // Each field is its name over its type in words (UX pass): Notes, a text field.
  await fields.getByRole("listitem").filter({ hasText: /^\s*Notes\s*Text\s*Remove…\s*$/u }).getByRole("button", { name: "Remove…" }).click();
  await expect(fields.getByText("Remove Notes from Contacts?", { exact: true })).toBeVisible();
  await fields.getByRole("button", { name: "Remove everywhere" }).click();
  await notice(page, "Field removed.");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: "Notes" })).toHaveCount(0);

  await page.goto(`${HOME}/apps/contacts`);
  await expect(headings(page)).toHaveText(["Name", "Email", "Stage", "Visits", "Spent"]);
});

test("a chart shows the totals of a query", READS, async ({ page }, testInfo) => {
  // The chart draws its bars at once rather than growing them in, so the screenshot shows them.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(`${HOME}/apps/contacts/stages`);
  const chart = page.getByRole("img", { name: /^Bar chart of People by stage: /u });
  await expect(chart.locator("canvas")).toBeVisible();
  // The fixtures' contacts, one at each stage: Ana Ruiz Active, Ben Okafor New, Carla Mendes Won. The bars come most
  // first (dataGate.js totals); stages with as many contacts may come either way round.
  const label = String(await chart.getAttribute("aria-label")).replace(/^Bar chart of People by stage: /u, "");
  expect(label.split(", ").sort()).toEqual(["Active 1", "New 1", "Won 1"]);
  await keepShot(page, testInfo.outputPath("chart.png"));
});

test("a button hands a task to a bot, which works on it in the presser's direct chat with it", async ({ page }) => {
  await page.goto(`${HOME}/apps/contacts`);
  await page.getByRole("row", { name: /Carla Mendes/u }).getByRole("button", { name: "Ask Otto" }).click();
  await notice(page, "Sent to Otto");
  // The person's one direct chat with Otto: asking for it finds the one the task went to, its line and Otto's reply last.
  const chat = await directChat(page, String((await botNamed(page, "Otto")).id));
  await expect.poll(async () => (await chatText(page, String(chat.id))).slice(-2)).toEqual(["Task from Contacts", STAND_IN_REPLY]);
});

test("the home's look applies to its apps", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps?tab=look`);
  // The look's own part, not its Preview's pretend app with a Save of its own.
  const look = page.getByRole("region", { name: "How this home's apps look" });
  await look.getByRole("button", { name: "Use #0B7A5B" }).click();
  await look.getByRole("button", { name: "Save", exact: true }).click();
  await notice(page, "Saved. Every app in this home uses the new look.");
  await page.goto(`${HOME}/apps/contacts`);
  await expect(page.getByRole("row", { name: /Ben Okafor/u })).toBeVisible();
  // Its primary colour, as the app's screen has it, is Material 3's light primary tone of the look's colour (the whole
  // scheme is made from that one colour); Vuetify's theme variable is its red, green and blue.
  await expect.poll(() => page.getByRole("main").evaluate((element) => getComputedStyle(element).getPropertyValue("--v-theme-primary").trim())).toBe("27,107,81");
  await keepShot(page, testInfo.outputPath("themed-app.png"));
});


// In a home of the test's own, removed afterwards even when it fails: the template's sample contacts (Ana Ruiz, Ben
// Okafor) go into the home's shared Contacts, which in the fixtures' home already has people of those names that the
// files after this one, in the same Test Preview, look up by name.
test("a template installs ready to use, pinned when the person says so", async ({ page }, testInfo) => {
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  cleanup.after(async () => {
    // Its records too, AnyAPI's tenant ws:<home>, and each draft's practice copy ws:<home>:p:<copy> (removeHome).
    await home.remove();
    await knex.destroy();
  });
  await page.goto(`${home.path}/apps?tab=templates`);
  const crm = page.locator('[data-template="crm"]');
  await expect(crm).toContainText("CRM");
  // Every template of the catalogue (D-141), Contacts and To-dos among them (D-130), in the gallery's order.
  const api = await homeApi(page, home.path);
  const { templates } = await api.get("/apps-templates");
  expect(templates.map((template: { key: string }) => template.key)).toEqual(TEMPLATE_KEYS);
  expect(TEMPLATE_KEYS).toEqual(expect.arrayContaining(["contacts", "todos", "crm"]));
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
  // CRM comes with its bot, Rapport (customer-follow-up), and needs nothing switched on.
  await notice(app, "CRM is installed and ready, with its bot, Rapport.");
  await expect(app.getByRole("button", { name: "Publish" })).toHaveCount(0);
  const { apps, pins } = await api.get("/apps");
  const installed = apps.find((one: { templateKey: string }) => one.templateKey === "crm");
  expect(pins).toEqual([...pinnedBefore, installed.id]);
  // Deals: the sample's two, each under its stage, and what each stage is worth beside them, in the home's currency
  // (D-337: the owner's preferred one when the home was made, US dollars here).
  await app.getByRole("link", { name: "Deals" }).first().click();
  await expect.poll(() => groupsOf(app)).toEqual([["Proposal", "Website refresh"], ["Won", "Support plan"]]);
  await expect.poll(async () => (await app.getByRole("complementary", { name: "By stage" }).innerText()).replace(/\s+/gu, " ").trim())
    .toBe("Worth, by stage Proposal · 1 $4,800.00 Won · 1 $1,200.00");
  // The pipeline is each contact's stage, kept in the contacts' CRM extension (D-130); the sample puts its contacts
  // in it.
  await app.getByRole("link", { name: "Pipeline" }).first().click();
  // Its stages come in their choices' order (Lead, Qualified, ..., Customer: runtime.js), as a pipeline runs.
  await expect.poll(() => groupsOf(app)).toEqual([["Qualified", "Ana Ruiz"], ["Customer", "Ben Okafor"]]);
  const chart = app.getByRole("img", { name: /^Bar chart of Worth, by stage: /u });
  await expect(chart).toBeVisible();
  expect((await chart.getAttribute("aria-label"))!.replace(/^[^:]*: /u, "").split(", ").sort()).toEqual(["Customer $1,200.00", "Qualified $4,800.00"]);
});

// The Leads fixture's scripts (tests/support/fixtures.mjs): grade, a formula function; top, a screen's data; promote, a
// row's button; lead_rules, a rule on the leads table.

/** Leads, with Fay Moss promoted by its row's Promote button (the promote script), once its note says so. */
async function promoteFay(page: Page) {
  await page.goto(`${HOME}/apps/leads`);
  await page.getByRole("row", { name: /Fay Moss/u }).first().getByRole("button", { name: "Promote" }).click();
  await notice(page, "Promoted Fay Moss");
}

/** The leads as their table's records: each one's values by field key. */
async function leads(page: Page) {
  const { table, records } = await (await page.request.get(`/api${HOME}/app-data/tables/leads/records?size=50`)).json();
  const field = (key: string) => table.fields.find((entry: { key: string }) => entry.key === key).id;
  return records.map((record: Record<string, unknown>) => ({ id: String(record.id), name: record[field("name")], stage: record[field("stage")], ref: record[field("ref")] }));
}

test("a formula function grades each lead in its column", READS, async ({ page }) => {
  await page.goto(`${HOME}/apps/leads`);
  // grade(score), worked out in the browser's sandbox: A from 80, B from 50, else C, in each row's Grade cell (the
  // table's third column: Name, Score, Grade).
  const gradeOf = (name: RegExp) => page.getByRole("row", { name }).first().getByRole("cell").nth(2);
  await expect(page.getByRole("columnheader").nth(2)).toHaveText("Grade");
  await expect(gradeOf(/Dora Lee/u)).toHaveText("A");
  await expect(gradeOf(/Eli Park/u)).toHaveText("B");
  await expect(gradeOf(/Fay Moss/u)).toHaveText("C");
});

test("data worked out by a script lists the three best leads, best first", READS, async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps/leads`);
  // The second table, Top 3: the header and three leads, best first (Dora Lee 91, Gus Hill 77, Eli Park 64).
  const top = page.getByRole("table").nth(1);
  await expect(top.getByRole("row")).toHaveCount(4);
  await expect(top.getByRole("row").nth(1)).toContainText("Dora Lee");
  await expect(top.getByRole("row").nth(2)).toContainText("Gus Hill");
  await expect(top.getByRole("row").nth(3)).toContainText("Eli Park");
  await keepShot(page, testInfo.outputPath("scripts-app.png"));
});

test("a row's button runs its script, which changes the record", async ({ page }) => {
  await promoteFay(page);
  await expect(page.getByRole("row", { name: /Fay Moss/u }).first()).toContainText("Won");
  expect((await leads(page)).find((lead: { name: string }) => lead.name === "Fay Moss").stage).toBe("Won");
});

test("a rule fills in a lead's reference, on a button's change too", async ({ page }) => {
  await promoteFay(page);
  expect((await leads(page)).find((lead: { name: string }) => lead.name === "Fay Moss").ref).toBe("L-FAY");
});

// A rule's refusal of a score over 100 is the record route's: tests/server/appsRuleRefusalRoute.integration.test.js.

test("the Logic tab shows each script in plain words, with its code and its latest runs, readable when chosen", async ({ page }, testInfo) => {
  await promoteFay(page);
  await page.getByRole("button", { name: "App details" }).click();
  await page.getByRole("tab", { name: "Logic" }).click();
  // Each script a panel, named by what it does, its kind, its key, when and its version.
  await expect(page.getByRole("button", { name: / · version \d+$/u })).toHaveCount(4);
  const promote = page.getByRole("button", { name: /^Marks a lead as won /u });
  await promote.click();
  await expect(page.getByText("records.update('leads'", { exact: false })).toBeVisible();
  // The views, a group named Show, the one on show pressed; the selected view's label reads clearly (it was drawn in its
  // segment's own colour, so it looked blank).
  const views = page.getByRole("group", { name: "Show" });
  const code = views.getByRole("button", { name: "Code", exact: true });
  await expect(code).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => textContrast(code)).toBeGreaterThanOrEqual(4.5);
  // Its latest runs (a page of the ones kept), named so: the one run this test made.
  const runs = views.getByRole("button", { name: "Latest runs (1)", exact: true });
  await runs.click();
  await expect(runs).toHaveAttribute("aria-pressed", "true");
  await expect(code).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByText(/^OK · /u)).toHaveCount(1);
  await expect(page.getByText("records.update('leads'", { exact: false })).toHaveCount(0);
  await expect.poll(() => textContrast(runs)).toBeGreaterThanOrEqual(4.5);
  await keepShot(page, testInfo.outputPath("logic-tab.png"));
});

test("an owner switches a script off at once in the Logic tab, and back on", async ({ page }) => {
  await page.goto(`${HOME}/apps/leads`);
  await page.getByRole("button", { name: "App details" }).click();
  await page.getByRole("tab", { name: "Logic" }).click();
  const promote = page.getByRole("button", { name: /^Marks a lead as won /u });
  await promote.click();
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(promote.getByText("Off", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect(promote.getByText("Off", { exact: true })).toHaveCount(0);
});

test("the Scripts tab lists an app's scripts, each with its key, its kind and its last run", async ({ page }) => {
  await promoteFay(page);
  await page.goto(`${HOME}/apps?tab=scripts`);
  await page.getByRole("button", { name: "Leads 4 scripts" }).click();
  const promoteRow = page.getByRole("main").getByRole("list", { name: "Scripts of Leads" }).getByRole("listitem").filter({ hasText: "Marks a lead as won" });
  await expect(promoteRow.getByRole("code")).toHaveText("promote");
  // What it does, its key, its kind and its last run's result, then how long ago that was.
  await expect(promoteRow).toHaveText(/^Marks a lead as won\s*promote\s*Button\s*OK · /u);
});

test("the Scripts tab keeps the addresses scripts may call, and never shows a secret header again", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps?tab=scripts`);
  await page.getByRole("button", { name: "Add an address" }).click();
  await page.getByLabel("Address (e.g. https://api.example.com)").fill("https://api.example.com");
  await page.getByRole("button", { name: "Add a secret header" }).click();
  await page.getByLabel("Header").fill("X-Api-Key");
  await page.getByLabel("Secret value").fill("not-a-real-key");
  await page.getByRole("button", { name: "Save" }).click();
  await notice(page, "Saved. Scripts can call these addresses.");
  await expect(page.getByLabel("Secret kept (type to replace)")).toHaveValue("");
  await keepShot(page, testInfo.outputPath("scripts-tab.png"));
});

test("Ask the Builder opens the app's own chat with the home's Builder, the same one every time", async ({ page }, testInfo) => {
  const api = await homeApi(page);
  const otto = await botNamed(page, "Otto");
  await api.put("/apps/builder", { botId: otto.id });

  // The app's chat (D-41): Public, named after the app, with the Builder and the person who asked, and a first line
  // saying where they asked from in its composer.
  await page.goto(`${HOME}/apps/contacts`);
  await page.getByRole("button", { name: "Ask the Builder" }).click();
  await expect(page).toHaveURL(/[?&]chat=\d+/u);
  const chatId = new URL(page.url()).searchParams.get("chat");
  const { chat } = await api.get(`/chats/${chatId}`);
  expect([chat.title, chat.kind, chat.directBotId, Boolean(chat.appId), chat.people.length]).toEqual(["Contacts", "public", null, true, 1]);
  expect(chat.bots.map((bot: { botId: string }) => String(bot.botId))).toEqual([String(otto.id)]);
  await expect(shell.chatChip(page, "Contacts")).toContainText("Public");
  // Asked from its list, whose navigation label is People (tests/support/fixtures.mjs).
  await expect(shell.composer(page)).toHaveValue('About the app "Contacts", its People screen: ');
  await keepShot(page, testInfo.outputPath("app-chat.png"));

  // The second time the same chat opens, and the home still has one chat for the app.
  await page.goto(`${HOME}/apps/contacts`);
  await page.getByRole("button", { name: "Ask the Builder" }).click();
  await expect(page).toHaveURL(new RegExp(`[?&]chat=${chatId}(&|$)`, "u"));
  await expect(shell.chatChip(page, "Contacts")).toBeVisible();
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

// The Orders fixture: total = price × quantity (D-78), worked out on every read; "With VAT" is the app's named formula,
// amount × 1.2. Mug: 12.50 × 4 = 50.00 (60.00 with VAT); Desk: 250.00 × 1.

/** The Orders list's totals by item, as shown: a region named by its label. */
const ordersTotals = (page: Page) => page.getByRole("region", { name: "Totals by item", exact: true });
const totalsText = (page: Page) => ordersTotals(page).innerText().then((text) => text.replace(/\s+/gu, " ").trim());

test("a calculated total shows in each row, and the totals add up the worked-out totals", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps/orders`);
  const mug = page.getByRole("row", { name: /Mug/u }).first();
  await expect(mug).toContainText("50.00");
  await expect(mug).toContainText("60.00");
  // Each item's total, most first, and the grand total, summed from the records' worked-out totals.
  await expect.poll(() => totalsText(page)).toBe("Totals by item Desk · 1 250.00 Mug · 1 50.00 Total 300.00");
  await keepShot(page, testInfo.outputPath("orders-list.png"));
});

test("a record's page shows the app's named formula worked out for it", READS, async ({ page }) => {
  await page.goto(`${HOME}/apps/orders`);
  await page.getByRole("row", { name: /Mug/u }).first().click();
  await expect(page.getByText("Mug: 60.00 with VAT", { exact: true })).toBeVisible();
});

// The edit form's calculated total, read-only and worked out as the person types, never sent: appFormCalculated.vitest.js.
test("a saved edit's total is worked out again in the list and the totals", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps/orders`);
  await page.getByRole("row", { name: /Mug/u }).first().click();
  await page.getByLabel("Quantity", { exact: true }).fill("6");
  await keepShot(page, testInfo.outputPath("orders-form.png"));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await notice(page, "Saved Mug");
  await expect(page.getByRole("row", { name: /Mug/u }).first()).toContainText("75.00");
  await expect.poll(() => totalsText(page)).toBe("Totals by item Desk · 1 250.00 Mug · 1 75.00 Total 325.00");
});

test("the Data tab can't sort by a calculated total, and a line says so", READS, async ({ page }) => {
  await page.goto(`${HOME}/apps/data/orders`);
  await expect(page.getByRole("row", { name: /Mug/u })).toContainText("50.00");
  // A column that sorts is one the keyboard reaches (tabindex 0); the total is none.
  await expect(page.getByRole("columnheader", { name: "Total" })).not.toHaveAttribute("tabindex", "0");
  await expect(page.getByRole("columnheader", { name: "Price" })).toHaveAttribute("tabindex", "0");
  await expect(page.getByTestId("apps-table-calculated-note")).toHaveText("Search and sorting leave out Total: it's calculated each time a record is shown, not stored.");
});

test("the Data tab's new record works out a calculated total as it's typed", async ({ page }, testInfo) => {
  await page.goto(`${HOME}/apps/data/orders`);
  await page.getByRole("button", { name: "New record" }).click();
  const dialog = page.getByRole("dialog", { name: "New in Orders" });
  await dialog.getByLabel("Item *").fill("Pen");
  await dialog.getByLabel("Price").fill("3");
  await dialog.getByLabel("Quantity").fill("2");
  await expect(dialog.getByLabel("Total")).toHaveValue("6.00");
  await expect(dialog).toContainText("Calculated: =price * quantity");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("row", { name: /Pen/u })).toContainText("6.00");
  await keepShot(page, testInfo.outputPath("orders-data.png"));
});

test("Fields says what a calculated field can't do", READS, async ({ page }) => {
  await page.goto(`${HOME}/apps/data/orders`);
  await page.getByRole("button", { name: "Fields" }).click();
  await expect(page.getByTestId("apps-fields-calculated-note")).toHaveText("Calculated fields aren't stored, so lists can't group by them, and filter or sort by one only when it's a number worked out by adding, subtracting, multiplying or dividing number fields. If you need more, ask the Builder for a stored field instead.");
});

test("removing a field a total is worked out from lists the apps using it and warns about the total", async ({ page }) => {
  await page.goto(`${HOME}/apps/data/orders`);
  await page.getByRole("button", { name: "Fields" }).click();
  const fields = page.getByRole("dialog", { name: "Fields of Orders" });
  await fields.getByRole("listitem").filter({ hasText: /^\s*Quantity\s*Number\s*Remove…\s*$/u }).getByRole("button", { name: "Remove…" }).click();
  await expect(fields.getByText("Remove Quantity from Orders?", { exact: true })).toBeVisible();
  // Where the field is used, by screen and in plain words (UX pass), never screen keys or the Builder's "part".
  await expect(fields.getByRole("listitem")).toHaveText(["Orders: on Edit, a box in a form; on List, a column"]);
  await expect(fields.getByText("Total is worked out from it, and will show “—” until the Builder changes its formula.", { exact: true })).toBeVisible();
  await fields.getByRole("button", { name: "Keep it" }).click();
  await expect(fields.getByRole("listitem").filter({ hasText: /^\s*Quantity\s*Number\s*Remove…\s*$/u })).toBeVisible();
});

test("on a phone the Data tab's buttons all fit, New record included", READS, async ({ page }, testInfo) => {
  // The bar wraps onto a second line instead of pushing New record past the screen's edge.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${HOME}/apps/data/orders`);
  await expect(page.getByRole("row", { name: /Mug/u })).toBeVisible();
  for (const name of ["Fields", "Import", "Export", "New record"]) await expect(page.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  await page.getByRole("button", { name: "New record" }).click();
  await expect(page.getByRole("dialog", { name: "New in Orders" }).getByLabel("Item *")).toBeVisible();
  await keepShot(page, testInfo.outputPath("data-tab-phone.png"));
});
