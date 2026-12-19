import { readFile } from "node:fs/promises";
import type { Locator } from "@playwright/test";
import { cleanupAfterEach, connectTestDb, deleteBot, expect, makeBot, newHome, openShell, shell, sidebarEntry, test, type Page, keepShot, shotPath } from "./harness";

// Spending (D-73, D-76) on the Test Preview target: what the home's work cost at its AI providers, by kind, bot and
// person, for any period and as a CSV; no bot shows a price beside it, and a use whose cost its provider didn't report
// shows as Unknown. The home is this file's own, a new home of the copy's one person, so no other spec's use reaches its
// figures, and it goes when the file's tests end. The tests of use add it straight to its daily and monthly totals, today
// (UTC), as recording does, the person's and some for nobody in particular, and take it away again when they end; their
// bot has its direct chat with the person (D-112), as a bot a person made has. A member's own use is for a copy built on
// Mercbot that has members to test.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/spending.spec.ts
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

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
  // The copy's one person as the report and the CSV name them: their display name, else their email's first part.
  const owner = await knex("users").where({ id: home.owner_user_id }).first("display_name", "email");
  const person = String(owner.display_name || String(owner.email).split("@")[0]);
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
    person,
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
  await expect(settings.getByRole("heading", { name: "Spending", exact: true, level: 2 })).toBeVisible();
  return settings;
}

/**
 * Chooses the report's period from its menu, as a person does, and waits for the menu to have gone: a press of Period
 * while the last menu is still closing lands on that menu, and its leaving option is no choice at all.
 */
async function choosePeriod(settings: Locator, period: string) {
  await settings.getByRole("button", { name: "Period" }).click();
  const choice = settings.page().getByRole("option", { name: period });
  await choice.click();
  await expect(choice).toHaveCount(0);
}

/**
 * The page's clock at noon (UTC) of the day the use was added to, running from there: the report's "today" is the
 * page's, so a run that crosses midnight UTC still reads the day it wrote.
 */
const onTheDay = (page: Page, day: string) => page.clock.install({ time: new Date(`${day}T12:00:00Z`) });

/**
 * A report line (an item of the By kind, By bot or By person list) by its name: there is one, and it shows each of
 * `parts` exactly.
 */
async function expectLine(report: Locator, name: string, parts: string[]) {
  const line = report.getByRole("listitem").filter({ has: report.page().getByText(name, { exact: true }) });
  await expect(line).toHaveCount(1);
  for (const part of parts) await expect(line.getByText(part, { exact: true })).toBeVisible();
}

// A figure of money as the page writes one: "$1.88", "<$0.01".
const MONEY = /\$\d/u;
const GB = 1024 ** 3;
const fitsTheWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test("the person sees what the home's work cost by kind, bot and person, and no bot shows a price", async ({ page }, testInfo) => {
  const home = await ownHome(page);
  const use = await writeUse(page, home, "Otto", OTTO_USE);
  // Each call the page makes for every bot's spending, which it never asks for.
  const perBot: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/spending/bots")) perBot.push(request.url());
  });
  cleanup.after(() => use.remove());
  // The chart drawn at once, so the screenshots show its bars at their height rather than growing.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await onTheDay(page, use.day);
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
  await shell.chatChip(page, "Otto").click();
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
  // The account button is named by the person.
  await page.getByRole("button", { name: use.person, exact: true }).click();
  await page.getByText("Spending", { exact: true }).hover();
  // The box beside the row: the menu the row opens, named by it (MercbotSpendingBox.vue).
  const menu = page.getByRole("menu", { name: /^Spending\s*\$1\.88$/u });
  await expect(menu.getByText("$1.88", { exact: true })).toBeVisible();
  await expect(menu.getByText("Everyone in this home", { exact: true })).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText(["See spending"]);
  await keepShot(page, testInfo.outputPath("menu.png"));
  await menu.getByText("See spending", { exact: true }).click();
  const settings = page.getByRole("dialog", { name: "Settings" });
  await expect(settings.getByRole("heading", { name: "Spending", exact: true, level: 2 })).toBeVisible();

  // This month, the report, the home's commands' internet today (D-127) and how it's counted: nothing else, each a
  // section named by its heading.
  await expect(settings.getByRole("heading", { level: 3 })).toHaveText(["This month", "Spending", "Internet today", "How spending is counted"]);
  for (const part of ["This month", "Spending", "Internet today", "How spending is counted"]) {
    await expect(settings.getByRole("region", { name: part, exact: true })).toBeVisible();
  }
  await expect(settings.getByTestId("month-spending")).toHaveText("$1.88");
  await expect(settings.getByText(/^This home in /u)).toBeVisible();
  const spending = settings.getByTestId("spending");
  await expect(spending.getByTestId("report-total")).toHaveText("$1.88");
  await expectLine(spending, "Otto", ["$1.88"]);
  // The premium and the economy AI are one "AI" line (Q32): 3 and 5 calls, $1.23 and $0.45.
  await expectLine(spending, "AI", ["8 AI calls", "$1.68"]);
  await expectLine(spending, "Pictures and photo reading", ["2 pictures", "$0.20"]);
  await expectLine(spending, "Computer time", ["1 h 30 min awake", "$0.00"]);
  await expect(spending.getByTestId("report-person")).toHaveCount(2);
  await expectLine(spending, "Bots' own work", ["$0.45"]);
  await expectLine(spending, use.person, ["$1.43"]);
  await expect(spending.getByText("Bots' own work is what nobody asked for at the time: the chats' computers, and bots tidying their memory.", { exact: true })).toBeVisible();
  await expect(settings.getByText("Spending is what your own keys' work costs at the AI providers, as each provider reports it; a use whose cost its provider didn't report is shown as unknown, never as $0. The time chats' computers are awake and bots' commands run is counted as use, with no cost. Days and months are UTC's.", { exact: true })).toBeVisible();
  await keepShot(page, testInfo.outputPath("spending-wide.png"));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(spending).toBeVisible();
  expect(await fitsTheWidth(page)).toBe(true);
  await keepShot(page, testInfo.outputPath("spending-phone.png"), { fullPage: true });
});

test("the person reads what was spent by month, day and week, and an older month, and downloads it as a CSV", async ({ page }, testInfo) => {
  // $21 today by a bot of the test's own: premium AI and pictures for the person, economy AI for nobody in particular;
  // and a month whose day-by-day totals are gone (14 months back): only its monthly totals, the person's premium AI.
  const home = await ownHome(page);
  const use = await writeUse(page, home, `Ledger ${Date.now().toString(36)}`, [
    ["person", "premium", { calls: 30, cost_nano: 15_000_000_000 }],
    ["person", "images", { calls: 10, images: 10, cost_nano: 1_550_000_000 }],
    ["nobody", "economy", { calls: 40, cost_nano: 4_450_000_000 }]
  ], { monthsBack: [{ months: 14, uses: [["person", "premium", { calls: 30, cost_nano: 15_000_000_000 }]] }] });
  cleanup.after(async () => {
    // Left first, so the page doesn't go on reading the bot once it's gone (the API guard would see that).
    await page.goto("about:blank");
    await use.remove();
  });
  // The chart drawn at once, so its screenshot shows the bars at their height rather than growing.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await onTheDay(page, use.day);
  await openShell(page, "", use.home);
  const settings = await openSpending(page);
  const report = settings.getByTestId("spending");
  await expect(report.getByTestId("report-total")).toHaveText("$21.00");
  await expectLine(report, "AI", ["70 AI calls", "$19.45"]);
  await expectLine(report, "Pictures and photo reading", ["10 pictures", "$1.55"]);
  await expectLine(report, use.bot.name, ["$21.00"]);
  await expect(report.getByTestId("report-person")).toHaveCount(2);
  await expectLine(report, "Bots' own work", ["$4.45"]);
  await expectLine(report, use.person, ["$16.55"]);
  await expect(report.getByRole("img", { name: /^Bar chart of spending by day/u })).toBeVisible();
  await report.scrollIntoViewIfNeeded();
  await keepShot(page, testInfo.outputPath("report-month.png"));

  // The same day alone, then its week. Which arrow stops where, a period with nothing spent, a custom range's problems
  // and an older month's note are the report's own rules, in tests/client/spendingReportStates.vitest.js.
  await choosePeriod(settings, "Day");
  await expect(report.getByTestId("report-total")).toHaveText("$21.00");
  // A day has no chart, and its total is the week's too, so the week's chart is what shows the week's report has
  // come, before the next menu opens over where it is drawn.
  const chart = report.getByRole("img", { name: /^Bar chart of spending by day/u });
  await expect(chart).toHaveCount(0);
  await choosePeriod(settings, "Week");
  await expect(chart).toBeVisible();
  await expect(report.getByTestId("report-total")).toHaveText("$21.00");

  // The CSV of this month: a line per day (UTC), bot, person and kind; the test's bot has three.
  await choosePeriod(settings, "Month");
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
    `${use.day},${bot},${use.person},AI,30,0,0,15,0`
  ]);
  // The person's line, named as the report names them (their display name, else their email's first part).
  expect(lines.filter((line) => line.includes(",Pictures and photo reading,"))).toEqual([`${use.day},${bot},${use.person},Pictures and photo reading,10,10,0,1.55,0`]);

  // A month older than the day-by-day totals: its monthly totals, described as the whole month, without a chart.
  for (let back = 0; back < 14; back += 1) await report.getByRole("button", { name: "Earlier" }).click();
  await expect(report.getByTestId("report-total")).toHaveText("$15.00");
  await expect(report).toContainText("Everyone in this home, the whole month in UTC.");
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
});

// Internet today says when the day (a UTC day, D-127) starts again as the time it is where the person is (their time
// zone, chosen in Settings or else the browser's): "at midnight" where it is midnight then, else the time there, with
// "tomorrow" when that is another day there. Each test pins the zone it reads it in.
test.describe("Internet today", () => {
  // The browser's zone, which the person's is while they choose none: UTC, where the day starts again at midnight.
  test.use({ timezoneId: "UTC" });

  /** Today's internet use of the file's home (UTC), as its gateways write it, taken away when the test ends: its row. */
  async function usedToday(page: Page, bytesIn: number, bytesOut: number) {
    const home = await ownHome(page);
    const knex = connectTestDb();
    const row = await knex("workspaces").where({ slug: home.slice("/w/".length) }).first();
    const today = new Date().toISOString().slice(0, 10);
    cleanup.after(async () => {
      await knex("internet_days").where({ workspace_id: row.id }).del();
      await knex.destroy();
    });
    await knex("internet_days").insert({ workspace_id: row.id, day: today, bytes_in: bytesIn, bytes_out: bytesOut, connections: 40 });
    return { home, knex, row, today };
  }

  test("the person sees how much of the home's internet its bots' commands used today, and when it starts again", async ({ page }, testInfo) => {
    // What the home's commands received and sent today (UTC), as their gateways write it (D-127): 1.5 GB in and 512 MB
    // out of the 20 GB a home may use in a day, then the whole day.
    const { home, knex, row, today } = await usedToday(page, 1.5 * GB, 0.5 * GB);
    await openShell(page, "", home);
    let settings = await openSpending(page);
    const internet = settings.getByRole("region", { name: "Internet today" });
    await expect(internet.getByTestId("internet-today")).toHaveText("2.0 GB of 20.0 GB");
    await expect(internet.getByRole("progressbar", { name: "2.0 GB of 20.0 GB of internet used today" })).toHaveAttribute("aria-valuenow", "10");
    await expect(internet.getByTestId("internet-ways")).toHaveText("Received 1.5 GB, sent 512.0 MB. It starts again at midnight.");
    await expect(internet.getByText("Each command may receive 2.0 GB and send 200.0 MB, and each bot may open 120 new connections a minute. A bot whose command goes past one is told why in its output.", { exact: true })).toBeVisible();
    await internet.scrollIntoViewIfNeeded();
    await keepShot(page, shotPath(testInfo, "internet-today.png"));

    // The whole day used: the bar is full, and it says when commands reach the internet again.
    await knex("internet_days").where({ workspace_id: row.id, day: today }).update({ bytes_in: 19.5 * GB, bytes_out: 0.5 * GB });
    await openShell(page, "", home);
    settings = await openSpending(page);
    await expect(settings.getByTestId("internet-today")).toHaveText("20.0 GB of 20.0 GB");
    await expect(settings.getByTestId("internet-ways")).toHaveText("Received 19.5 GB, sent 512.0 MB. Used up: commands reach the internet again at midnight.");
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await fitsTheWidth(page)).toBe(true);
  });

  test("the person who chose Perth's time zone reads that the internet starts again tomorrow at 8:00 am", async ({ page }, testInfo) => {
    const { home, today } = await usedToday(page, 1.5 * GB, 0.5 * GB);
    // The person chose Australia/Perth (UTC+8, no summer time) and Australian English in Settings, on this device; their
    // account's zone was already checked here, so the page leaves it as it is. It is noon UTC today: 8 pm in Perth, so
    // the next midnight UTC is 8:00 am tomorrow there.
    await page.addInitScript(() => {
      const key = "mercbot.shell";
      const kept = JSON.parse(localStorage.getItem(key) || "{}");
      localStorage.setItem(key, JSON.stringify({ ...kept, timeZone: "Australia/Perth", language: "en-AU", accountZoneChecked: true }));
    });
    await page.clock.install({ time: new Date(`${today}T12:00:00Z`) });
    await openShell(page, "", home);
    const settings = await openSpending(page);
    const internet = settings.getByRole("region", { name: "Internet today" });
    await expect(internet.getByTestId("internet-ways")).toHaveText("Received 1.5 GB, sent 512.0 MB. It starts again tomorrow at 8:00 am.");
    await internet.scrollIntoViewIfNeeded();
    await keepShot(page, shotPath(testInfo, "internet-today-perth.png"));
  });
});

// A reply's call whose provider reports no cost is recorded as of unknown cost, never $0 (replyUsage.integration.test.js,
// usage.integration.test.js); here, the day's totals holding one such call, as recording leaves them.
test("a bot's use of unknown cost shows as Unknown in Spending, never $0", async ({ page }) => {
  const home = await ownHome(page);
  const use = await writeUse(page, home, `Counted ${Date.now().toString(36)}`, [["person", "premium", { calls: 1, cost_nano: 0, unknown_cost_calls: 1 }]]);
  cleanup.after(async () => {
    // Left first, so the page doesn't go on reading the bot once it's gone (the API guard would see that).
    await page.goto("about:blank");
    await use.remove();
  });
  await onTheDay(page, use.day);
  await openShell(page, "", use.home);
  const settings = await openSpending(page);
  await expectLine(settings.getByTestId("spending"), use.bot.name, ["Unknown"]);
});
