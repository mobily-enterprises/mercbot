import { readFile } from "node:fs/promises";
import { connectTestDb, deleteBot, expect, homeApi, makeBot, newHome, openShell, shell, sidebarEntry, test, type Page, keepShot } from "./harness";

// Spending (D-73, D-76) on the Test Preview target: what the home's work cost at its AI providers, by kind, bot and
// person, for any period and as a CSV; no bot shows a price beside it. Nothing is held and no work is ever refused: a
// bot's reply is recorded with its provider's cost. The home is this file's own, a new home of the copy's one person,
// so no other spec's use reaches its figures, and it goes when the file's tests end. The first two tests add their use
// straight to its daily and monthly totals, today (UTC), as recording does (the stand-in model's calls cost a small
// fraction of a cent), the person's and some for nobody in particular, and take it away again when they end; their bot
// has its direct chat with the person (D-112), as a bot a person made has. A member's own use is for a copy built on
// Mercbot that has members to test.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/spending.spec.ts
// The test target's AI is the stand-in model (tools/standInModel.mjs): a reply says so in the chat.
const STAND_IN_REPLY = /runs on a stand-in model, which only plays the bot templates/u;
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

// The file's home's address, once a test has made it.
let ownHomeAddress = "";

/** The file's own home: a new home of the one person, made as the home switcher's New home makes it. */
async function ownHome(page: Page) {
  if (!ownHomeAddress) ownHomeAddress = (await newHome(page, `Spending ${Date.now().toString(36)}`)).path;
  return ownHomeAddress;
}

// The file's home goes once its tests are done, with all in it, so the next spec on this Test Preview finds the
// person's homes as the fixtures made them.
test.afterAll(async () => {
  if (!ownHomeAddress) return;
  const knex = connectTestDb();
  try {
    const home = await knex("workspaces").where({ slug: ownHomeAddress.slice("/w/".length) }).first("id");
    if (!home) return;
    await knex("conversations").where({ workspace_id: home.id }).del();
    await knex("bots").where({ workspace_id: home.id }).del();
    for (const table of ["usage_events", "usage_daily", "usage_monthly", "internet_days", "workspace_settings", "workspace_memberships"]) {
      await knex(table).where({ workspace_id: home.id }).del();
    }
    await knex("workspaces").where({ id: home.id }).del();
    ownHomeAddress = "";
  } finally {
    await knex.destroy();
  }
});

// Whose use: the person's, or nobody in particular's (work for no one person, recorded as user 0).
type Use = [who: "person" | "nobody", kind: string, amounts: Record<string, number>];

/**
 * Adds a bot called `botName` to the home at `address`, and `uses` of it to the home's totals, today, and in
 * `monthsBack` more months back (monthly totals only). Answers the bot and how to take it all away again.
 */
async function writeUse(page: Page, address: string, botName: string, uses: Use[], { monthsBack = [] as Array<{ months: number, uses: Use[] }> } = {}) {
  // The person's direct chat with it, past the short introduction a bot starts on its first look: that is an AI call,
  // made a moment after the chat opens, which would add to the figures these tests read exactly. Deleting the bot
  // deletes its chat.
  const bot = await makeBot(page, botName, { home: address });
  const knex = connectTestDb();
  const home = await knex("workspaces").where({ slug: address.slice("/w/".length) }).first();
  const undo: Array<() => Promise<unknown>> = [() => deleteBot(page, bot.id, address)];
  async function add(table: string, key: Record<string, unknown>, amounts: Record<string, number>) {
    await knex(table).insert({ ...key, bot_name: bot.name, ...amounts });
    undo.push(() => knex(table).where(key).del());
  }
  const keyOf = ([who, kind]: Use) => ({ workspace_id: home.id, bot_id: bot.id, user_id: who === "person" ? home.owner_user_id : 0, kind });
  const today = new Date().toISOString().slice(0, 10);
  for (const use of uses) {
    await add("usage_daily", { ...keyOf(use), day: today }, use[2]);
    await add("usage_monthly", { ...keyOf(use), month: `${today.slice(0, 7)}-01` }, use[2]);
  }
  for (const { months, uses: old } of monthsBack) {
    const now = new Date();
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1)).toISOString().slice(0, 10);
    for (const use of old) await add("usage_monthly", { ...keyOf(use), month }, use[2]);
  }
  return {
    home: address,
    // The day (UTC) its use was added to, as the CSV's lines name it.
    day: today,
    bot: { id: bot.id, name: bot.name },
    async remove() {
      for (const step of undo.reverse()) await step();
      await knex.destroy();
    }
  };
}

// $1.88 in all by Otto: $1.23 of premium AI, two pictures for $0.20 and an hour and a half of its computer's time
// (counted, with no cost) for the person, and $0.45 of economy AI for nobody in particular.
const OTTO_USE: Use[] = [
  ["person", "premium", { calls: 3, cost_nano: 1_230_000_000 }],
  ["person", "images", { calls: 2, images: 2, cost_nano: 200_000_000 }],
  ["person", "computer", { seconds: 5400 }],
  ["nobody", "economy", { calls: 5, cost_nano: 450_000_000 }]
];

/** Settings → Spending, from the search palette. */
async function openSpending(page: Page) {
  await page.keyboard.press("Control+k");
  // Into the palette's own box: a page just loaded can hand the keys back to the message box.
  const search = page.getByRole("dialog", { name: "Search" }).getByRole("combobox", { name: "Search" });
  await search.fill("Settings: Spending");
  await search.press("Enter");
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Spending", exact: true })).toBeVisible();
  return settings;
}

// A figure of money as the page writes one: "$1.88", "<$0.01".
const MONEY = /\$\d/u;
const fitsTheWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test("the person sees what the home's work cost by kind, bot and person, and no bot shows a price", async ({ page }, testInfo) => {
  const home = await ownHome(page);
  const use = await writeUse(page, home, "Otto", OTTO_USE);
  // Each call the page makes for every bot's spending, which it never asks for.
  const perBot: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/spending/bots")) perBot.push(request.url());
  });
  try {
    // The chart drawn at once, so the screenshots show its bars at their height rather than growing.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openShell(page, "", use.home);
    // No bot shows what it cost (the owner, 2026-11-20: "unnecessary and inappropriate to see"): nothing beside its chat
    // in the sidebar's Bots with the pointer over it or the keyboard on it (D3), in its chat or on
    // its card, or in search. What Otto cost is in Settings → Spending's totals by bot, below.
    const sidebar = shell.sidebar(page);
    const otto = await sidebarEntry(page, "Bots", "Otto");
    await otto.hover();
    await keepShot(page, testInfo.outputPath("sidebar-hover.png"));
    // Onto Otto's chat with the keyboard, from whatever comes before it.
    await otto.focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(otto).toBeFocused();
    await expect(sidebar).not.toContainText(MONEY);
    await expect(sidebar.locator('[title*="this month"], [title*="all time"]')).toHaveCount(0);
    await otto.click();
    const chat = shell.chat(page);
    await chat.getByRole("button", { name: "Otto details" }).click();
    const details = shell.details(page, "Otto's card");
    await expect(details).toBeVisible();
    await expect(chat).not.toContainText(MONEY);
    await expect(details).not.toContainText(MONEY);
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: "Search" });
    await palette.getByRole("combobox", { name: "Search" }).fill("Otto");
    await expect(palette.getByRole("option").filter({ hasText: "Otto" }).first()).toBeVisible();
    await expect(palette).not.toContainText(MONEY);
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    expect(perBot, "the page never asks for each bot's spending").toEqual([]);

    // The account menu's first row is this month's spending, whose it is, and the way to Settings → Spending.
    await page.locator(".mb-account").click();
    await page.getByText("Spending", { exact: true }).hover();
    const menu = page.locator(".mb-spending");
    await expect(menu).toContainText("$1.88");
    await expect(menu.locator(".mb-spending__note")).toHaveText("Everyone in this home");
    await expect(menu.locator(".v-list-item")).toHaveText(["See spending"]);
    await keepShot(page, testInfo.outputPath("menu.png"));
    await menu.getByText("See spending", { exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await expect(settings.getByRole("heading", { name: "Spending", exact: true })).toBeVisible();

    // This month, the report, the home's commands' internet today (D-127) and how it's counted: nothing else.
    await expect(settings.locator(".mb-set-group")).toHaveText(["This month", "Spending", "Internet today", "How spending is counted"]);
    await expect(settings.getByTestId("month-spending")).toHaveText("$1.88");
    await expect(settings.getByText(/^This home in /u)).toBeVisible();
    const spending = settings.getByTestId("spending");
    await expect(spending.getByTestId("report-total")).toHaveText("$1.88");
    await expect(spending.locator(".mb-report__line").filter({ hasText: "Otto" }).first()).toContainText("$1.88");
    // The premium and the economy AI are one "AI" line (Q32).
    const ai = spending.locator(".mb-report__line").filter({ has: page.locator(".mb-report__name", { hasText: /^AI$/u }) });
    await expect(ai).toHaveCount(1);
    await expect(ai).toContainText("$1.68");
    await expect(spending.locator(".mb-report__line").filter({ hasText: "Pictures" })).toContainText("2 pictures");
    await expect(spending.locator(".mb-report__line").filter({ hasText: "Pictures" })).toContainText("$0.20");
    await expect(spending.locator(".mb-report__line").filter({ hasText: "Computer time" })).toContainText("1 h 30 min awake");
    await expect(spending.locator(".mb-report__line").filter({ hasText: "Computer time" })).toContainText("$0.00");
    await expect(spending.getByTestId("report-person")).toHaveCount(2);
    await expect(spending.getByTestId("report-person").filter({ hasText: "Bots' own work" })).toContainText("$0.45");
    await expect(spending.getByText("Bots' own work is what nobody asked for at the time", { exact: false })).toBeVisible();
    await expect(settings.getByText("Spending is what your own keys' work costs at the AI providers, as each provider reports it", { exact: false })).toBeVisible();
    await expect(settings.getByText("The time chats' computers are awake and bots' commands run is counted as use, with no cost.", { exact: false })).toBeVisible();
    await keepShot(page, testInfo.outputPath("spending-wide.png"));
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(spending).toBeVisible();
    expect(await fitsTheWidth(page)).toBe(true);
    await keepShot(page, testInfo.outputPath("spending-phone.png"), { fullPage: true });
  } finally {
    await use.remove();
  }
});

test("the person reads what was spent by day, week and range, and downloads it as a CSV", async ({ page }, testInfo) => {
  // $21 today by a bot of the test's own: premium AI and pictures for the person, economy AI for nobody in particular;
  // and a month whose day-by-day totals are gone (14 months back): only its monthly totals, the person's premium AI.
  const home = await ownHome(page);
  const use = await writeUse(page, home, `Ledger ${Date.now().toString(36)}`, [
    ["person", "premium", { calls: 30, cost_nano: 15_000_000_000 }],
    ["person", "images", { calls: 10, images: 10, cost_nano: 1_550_000_000 }],
    ["nobody", "economy", { calls: 40, cost_nano: 4_450_000_000 }]
  ], { monthsBack: [{ months: 14, uses: [["person", "premium", { calls: 30, cost_nano: 15_000_000_000 }]] }] });
  try {
    // The chart drawn at once, so its screenshot shows the bars at their height rather than growing.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openShell(page, "", use.home);
    const settings = await openSpending(page);
    const report = settings.getByTestId("spending");
    await expect(report.getByTestId("report-total")).toHaveText("$21.00");
    await expect(report.locator(".mb-report__line").filter({ has: page.locator(".mb-report__name", { hasText: /^AI$/u }) })).toContainText("$19.45");
    await expect(report.locator(".mb-report__line").filter({ hasText: "Pictures" })).toContainText("10 pictures");
    await expect(report.locator(".mb-report__line").filter({ hasText: use.bot.name })).toContainText("$21.00");
    await expect(report.getByTestId("report-person")).toHaveCount(2);
    await expect(report.getByTestId("report-person").filter({ hasText: "$4.45" })).toHaveCount(1);
    await expect(report.getByRole("img", { name: /^Bar chart of spending by day/u })).toBeVisible();
    await report.scrollIntoViewIfNeeded();
    await keepShot(page, testInfo.outputPath("report-month.png"));

    // The same day alone, its week, then a range of days.
    await settings.getByRole("button", { name: "Period" }).click();
    await page.getByRole("option", { name: "Day" }).click();
    await expect(report.getByTestId("report-total")).toHaveText("$21.00");
    await expect(report.getByRole("button", { name: "Later" })).toBeDisabled();
    await report.getByRole("button", { name: "Earlier" }).click();
    await expect(report.getByText("Nothing was spent in this period.")).toBeVisible();
    // Back to today before its week: the report keeps the day it shows when the period changes, and yesterday's week
    // (Monday to Sunday) or month leaves today out on a Monday or a 1st.
    await report.getByRole("button", { name: "Later" }).click();
    await expect(report.getByTestId("report-total")).toHaveText("$21.00");
    // A day has no chart, and its total is the week's too, so the week's chart is what shows the week's report has
    // come, before the next menu opens over where it is drawn.
    const chart = report.getByRole("img", { name: /^Bar chart of spending by day/u });
    await expect(chart).toHaveCount(0);
    await settings.getByRole("button", { name: "Period" }).click();
    await page.getByRole("option", { name: "Week" }).click();
    await expect(chart).toBeVisible();
    await expect(report.getByTestId("report-total")).toHaveText("$21.00");
    await settings.getByRole("button", { name: "Period" }).click();
    await page.getByRole("option", { name: "Custom range" }).click();
    await report.getByLabel("From", { exact: true }).fill("2026-01-02");
    await report.getByLabel("To", { exact: true }).fill("2026-01-01");
    await expect(report.getByRole("alert")).toHaveText("The last day comes before the first.");
    // From the first day whose daily totals are still kept (the first of the month a year before this one), whenever
    // this runs.
    const now = new Date();
    const kept = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 12, 1));
    await report.getByLabel("To", { exact: true }).fill(new Date(kept.getTime() + 30 * 86_400_000).toISOString().slice(0, 10));
    await report.getByLabel("From", { exact: true }).fill(kept.toISOString().slice(0, 10));
    await expect(report.getByRole("alert")).toHaveCount(0);

    // The CSV of this month: a line per day (UTC), bot, person and kind; the test's bot has three.
    await settings.getByRole("button", { name: "Period" }).click();
    await page.getByRole("option", { name: "Month" }).click();
    const [download] = await Promise.all([page.waitForEvent("download"), report.getByTestId("spending-csv").click()]);
    expect(download.suggestedFilename()).toMatch(/^mercbot-spending-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.csv$/u);
    const csv = (await readFile(await download.path(), "utf8")).trim().split("\r\n");
    expect(csv[0]).toBe("Day,Bot,Person,Kind,Uses,Pictures,Seconds,Spent (USD),Uses of unknown cost");
    const lines = csv.slice(1).filter((line) => line.includes(`,${use.bot.name},`));
    expect(lines).toHaveLength(3);
    const bot = use.bot.name;
    // The premium and the economy AI are each "AI" (Q32): nobody's, then the person's, one line each.
    expect(lines.filter((line) => line.includes(",AI,"))).toEqual([
      `${use.day},${bot},Bots' own work,AI,40,0,0,4.45,0`,
      expect.stringMatching(new RegExp(`^${use.day},${bot},(?!Bots' own work)[^,]+,AI,30,0,0,15,0$`, "u"))
    ]);
    // The person's line, named as the report names them (their display name, else their email's first part).
    expect(lines.find((line) => line.includes(",Pictures,"))).toMatch(new RegExp(`^${use.day},${bot},(?!Bots' own work)[^,]+,Pictures,10,10,0,1\\.55,0$`, "u"));

    // A month older than the day-by-day totals: its monthly totals, described as the whole month, without a chart.
    for (let back = 0; back < 14; back += 1) await report.getByRole("button", { name: "Earlier" }).click();
    await expect(report.getByTestId("report-total")).toHaveText("$15.00");
    await expect(report).toContainText("Everyone in this home, the whole month in UTC.");
    await expect(report.getByText("Day-by-day totals are kept 13 months; older months keep only their monthly totals, so there's no chart.")).toBeVisible();
    await expect(report.getByRole("img", { name: /^Bar chart of spending by day/u })).toHaveCount(0);
    await report.scrollIntoViewIfNeeded();
    await keepShot(page, testInfo.outputPath("report-old-month.png"));
    for (let back = 0; back < 14; back += 1) await report.getByRole("button", { name: "Later" }).click();
    await expect(report.getByTestId("report-total")).toHaveText("$21.00");
    await expect(report).toContainText("Everyone in this home, by day in UTC.");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(report).toBeVisible();
    expect(await fitsTheWidth(page)).toBe(true);
    await keepShot(page, testInfo.outputPath("phone-report.png"));
  } finally {
    // Left first, so the page doesn't go on reading the bot once it's gone (the API guard would see that).
    await page.goto("about:blank");
    await use.remove();
  }
});

test("the person sees how much of the home's internet its bots' commands used today, and when it starts again", async ({ page }, testInfo) => {
  // What the home's commands received and sent today (UTC), as their gateways write it (D-127): 1.5 GB in and 512 MB
  // out of the 20 GB a home may use in a day, then the whole day.
  const home = await ownHome(page);
  const knex = connectTestDb();
  const row = await knex("workspaces").where({ slug: home.slice("/w/".length) }).first();
  const today = new Date().toISOString().slice(0, 10);
  const GB = 1024 ** 3;
  try {
    await knex("internet_days").insert({ workspace_id: row.id, day: today, bytes_in: 1.5 * GB, bytes_out: 0.5 * GB, connections: 40 });
    await openShell(page, "", home);
    let settings = await openSpending(page);
    const internet = settings.locator(".mb-internet");
    await expect(internet.getByTestId("internet-today")).toHaveText("2.0 GB of 20.0 GB");
    await expect(internet.getByRole("progressbar", { name: "2.0 GB of 20.0 GB of internet used today" })).toHaveAttribute("aria-valuenow", "10");
    await expect(internet.getByTestId("internet-ways")).toHaveText("Received 1.5 GB, sent 512.0 MB. It starts again at midnight UTC.");
    await expect(internet).toContainText("Each command may receive 2.0 GB and send 200.0 MB, and each bot may open 120 new connections a minute.");
    await internet.scrollIntoViewIfNeeded();
    await keepShot(page, testInfo.outputPath("internet-today.png"));

    // The whole day used: the bar is full, and it says when commands reach the internet again.
    await knex("internet_days").where({ workspace_id: row.id, day: today }).update({ bytes_in: 19.5 * GB, bytes_out: 0.5 * GB });
    await openShell(page, "", home);
    settings = await openSpending(page);
    await expect(settings.getByTestId("internet-today")).toHaveText("20.0 GB of 20.0 GB");
    await expect(settings.getByTestId("internet-ways")).toHaveText("Received 19.5 GB, sent 512.0 MB. Used up: commands reach the internet again at midnight UTC.");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await fitsTheWidth(page)).toBe(true);
  } finally {
    await knex("internet_days").where({ workspace_id: row.id }).del();
    await knex.destroy();
  }
});

test("a bot's reply whose provider reports no cost is recorded as unknown, never $0, and nothing is held or refused", async ({ page }) => {
  const home = await ownHome(page);
  await openShell(page, "", home);
  const api = await homeApi(page, home);
  const name = `Counted ${Date.now().toString(36)}`;
  // The person's direct chat with it, past its first greeting, which is an AI call of its own.
  const bot = await makeBot(page, name, { home });
  const direct = { id: bot.chatId };
  const knex = connectTestDb();
  try {
    const sent = await api.post(`/chats/${direct.id}/messages`, { text: "What can you do?", clientId: `e2e-${Date.now()}` });
    // The person's message comes last in the answer, after any earlier ones it changed (A's sendMessage).
    const question = sent.messages.at(-1);
    await api.post(`/chats/${direct.id}/reply`, { afterMessageId: question.id, timeZone: "UTC", language: "en" });
    const { messages } = await api.get(`/chats/${direct.id}/messages`);
    const replies = messages.filter((message: { authorBotId?: string | null }) => String(message.authorBotId) === String(bot.id));
    expect(replies.some((message: { body?: { text?: string } }) => STAND_IN_REPLY.test(message.body?.text || "")), "the bot replied").toBe(true);

    // Its one AI call (a bot of no template answers the stand-in in one step; its greeting was skipped), in the day's
    // totals as the reply ends. The stand-in reports no cost, and Mercbot keeps no price list (D-272): the call's cost is
    // unknown, counted apart from the known costs, never as $0.
    const today = new Date().toISOString().slice(0, 10);
    const totals = async () => (await knex("usage_daily").where({ bot_id: bot.id, day: today })
      .sum({ calls: "calls", cost: "cost_nano", unknown: "unknown_cost_calls" }).first()) as { calls: string | null, cost: string | null, unknown: string | null };
    await expect.poll(async () => Number((await totals()).calls)).toBe(1);
    const [call] = await knex("usage_events").where({ bot_id: bot.id });
    const used = { cacheHit: Number(call.cache_hit_tokens), cacheMiss: Number(call.cache_miss_tokens), output: Number(call.output_tokens) };
    expect([call.state, used, call.cost_nano], "the stand-in's own figures, and no cost").toEqual(["done", { cacheHit: 0, cacheMiss: 100, output: 20 }, null]);
    expect([Number((await totals()).cost), Number((await totals()).unknown)], "no known cost, one call of unknown cost").toEqual([0, 1]);

    // Settings → Spending counts it under the bot.
    await openShell(page, "", home);
    const settings = await openSpending(page);
    await expect(settings.getByTestId("spending").locator(".mb-report__line").filter({ hasText: name })).toBeVisible();
  } finally {
    await knex.destroy();
    await deleteBot(page, bot.id, home);
  }
});
