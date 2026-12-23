import { type Knex } from "knex";
import { HOME, MADE_UP, cleanupAfterEach, connectTestDb, deleteBot, expect, homeApi, makeBot, openShell, seedMessage, shell, skipPause, test, type Page } from "./harness";

// The final sweep's finishing touches, on the Test Preview target: the "new messages" pill while scrolled up,
// the right-click menus on messages and pictures, how the person's own messages lay out on a phone and on a
// computer, and the Library's ages, hover cards and page actions. Each test makes its own bot, works in the person's
// direct chat with it (D-112), writes what it needs straight to the database or through the API, and deletes the bot
// after. Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/final-sweep.spec.ts
// The test target's AI is the stand-in model (tools/standInModel.mjs): a reply says so in the chat.
const STAND_IN_REPLY = /runs on a stand-in model, which only plays the bot templates/u;
// Any refused API call from the page, or JSKIT's error dialog, fails the test (harness.ts). Copy reads the clipboard.
test.use({ apiGuard: true, permissions: ["clipboard-read", "clipboard-write"] });
const cleanup = cleanupAfterEach();

const { chat, menuItems } = shell;
const clipboardText = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

type Made = {
  bot: { id: string };
  name: string;
  chat: { id: string; homeId: string; personId: string };
  headers: { "csrf-token": string };
  knex: Knex;
};

// A new bot for one test and the person's direct chat with it, past its first greeting, deleted afterwards (its chat
// goes with it).
async function withBot(page: Page, label: string, run: (made: Made) => Promise<void>) {
  const api = await homeApi(page);
  const bot = await makeBot(page, `${label} ${Date.now().toString(36)}`);
  const knex = connectTestDb();
  cleanup.after(async () => {
    await knex.destroy();
    await deleteBot(page, bot.id);
  });
  const row = await knex("conversations").where({ id: bot.chatId }).first();
  const chatOf = { id: bot.chatId, homeId: String(row.workspace_id), personId: String(row.direct_user_id) };
  await run({ bot: { id: bot.id }, name: bot.name, chat: chatOf, headers: api.headers, knex });
}

// Messages written into the person's chat with the bot, oldest first: [kind, role, body, and when, if not now]. A
// person's ("user") is the person's own; a bot's is the bot's. Their ids.
async function seed({ bot, chat: { id, homeId, personId }, knex }: Made, rows: Array<[string, string, object, Date?]>) {
  const ids: string[] = [];
  for (const [kind, role, body, createdAt] of rows) {
    const author = role === "user" ? { userId: personId } : role === "bot" ? { botId: bot.id } : {};
    const messageId = await seedMessage(knex, { homeId, chatId: id, kind, body, ...author });
    if (createdAt) await knex("messages").where({ id: messageId }).update({ created_at: createdAt });
    ids.push(messageId);
  }
  return ids;
}

// A file put in the chat's folder, as the chat's attach does (?chat=&bot=: into /files/chat/Uploads); its path.
async function upload(page: Page, { bot, chat: { id }, headers }: Made, name: string, mimeType: string, buffer: Buffer) {
  const response = await page.request.post(`/api${HOME}/files/upload?chat=${id}&bot=${bot.id}`, { headers, multipart: { file: { name, mimeType, buffer } } });
  expect(response.ok(), await response.text()).toBe(true);
  return String((await response.json()).path);
}

// An orange picture, drawn by the page: a small one unless a size is given.
async function pictureBytes(page: Page, width = 160, height = 120) {
  const data = await page.evaluate(({ w, h }) => {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const pen = canvas.getContext("2d") as CanvasRenderingContext2D;
    pen.fillStyle = "#F2994A";
    pen.fillRect(0, 0, w, h);
    return canvas.toDataURL("image/png");
  }, { w: width, h: height });
  return Buffer.from(data.split(",")[1], "base64");
}

// The home, then the person's direct chat with the bot from the chat list, where it's named for its bot.
async function openChat(page: Page, name: string) {
  await openShell(page);
  await shell.chatRow(page, name).click();
  await expect(chat(page).getByRole("textbox", { name: `Message ${name}` })).toBeVisible();
}

test("a reply that arrives while scrolled up shows in a new messages pill, which goes down to it or is dismissed", async ({ page }) => {
  await page.clock.install();
  await withBot(page, "Pill", async (made) => {
    await seed(made, Array.from({ length: 60 }, (_, index): [string, string, object] => ["text", index % 2 ? "bot" : "user", { text: `Line ${index + 1}` }]));
    await openChat(page, made.name);
    await expect(chat(page).getByText("Line 60", { exact: true })).toBeVisible();
    // The chat's scrolling part, by its class: it has no role (a scroll position is the page's, not a person's to find).
    const scroller = chat(page).locator(".mb-chat__scroller");
    const pill = chat(page).getByRole("status").filter({ has: page.getByRole("button", { name: "Dismiss new messages" }) });
    const pillCount = pill.getByRole("button", { name: /^\d+ new messages?$/u });
    const toLatest = chat(page).getByRole("button", { name: "Scroll to the latest message" });
    // A question and its answer, from elsewhere (the API): the page hears of them from the server.
    const askElsewhere = async (text: string) => {
      const sent = await page.request.post(`/api${HOME}/chats/${made.chat.id}/messages`, { headers: made.headers, data: { text, clientId: `e2e-${Date.now()}` } });
      expect(sent.ok(), await sent.text()).toBe(true);
      // The person's message comes last in the answer, after any earlier ones it changed (A's sendMessage).
      const question = (await sent.json()).messages.at(-1);
      const replied = await page.request.post(`/api${HOME}/chats/${made.chat.id}/reply`, { headers: made.headers, data: { afterMessageId: question.id, timeZone: "UTC", language: "en" } });
      expect(replied.ok(), await replied.text()).toBe(true);
    };

    // Up to the top, once the chat's own glide down has ended: a scroll during it (900 ms on the page's clock, useChatScroll)
    // counts as the chat's. Once the glide is at the bottom, the clock skips what is left of its 900 ms.
    const scrollUp = async () => {
      await expect.poll(() => scroller.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight), { intervals: [50] })
        .toBeLessThan(2);
      await page.clock.fastForward(1000);
      await scroller.evaluate((element) => element.scrollTo({ top: 0 }));
    };

    await scrollUp();
    await expect(toLatest).toBeVisible();
    await askElsewhere(`Pill question ${Date.now()}`);
    await expect(pillCount, "the person's own question isn't counted, the answer is").toHaveText("1 new message");
    await expect(chat(page).getByText(STAND_IN_REPLY).last()).not.toBeInViewport();
    expect(await scroller.evaluate((element) => element.scrollTop), "the view stays where it was").toBeLessThan(80);
    await pillCount.click();
    await expect(chat(page).getByText(STAND_IN_REPLY).last()).toBeInViewport();
    await expect(pill).toBeHidden();

    await scrollUp();
    await askElsewhere(`Pill question again ${Date.now()}`);
    await expect(pillCount).toHaveText("1 new message");
    await pill.getByRole("button", { name: "Dismiss new messages" }).click();
    await expect(pill).toBeHidden();
    await expect(toLatest, "dismissed, the plain button is back").toBeVisible();
    await expect(chat(page).getByText(STAND_IN_REPLY).last()).not.toBeInViewport();
  });
});

test("right-clicking a message offers Reply and Copy, a bot's adds reactions, and a picture copies or saves", async ({ page }) => {
  // The page's clock, running as usual until it is held below. Each copy says so in a snackbar, one after another, 5 s
  // each: the clock skips those still ahead of the last.
  await page.clock.install();
  await withBot(page, "Menus", async (made) => {
    const path = await upload(page, made, "cake.png", "image/png", await pictureBytes(page));
    await seed(made, [
      ["text", "user", { text: "What's for dinner?" }],
      ["text", "bot", { heading: "Dinner", bullets: ["Soup", "Bread"] }],
      ["pictures", "bot", { images: [{ path, title: "Cake", caption: "A cake" }] }]
    ]);
    await openChat(page, made.name);
    // Each message by its words, and the picture by its button.
    const answered = chat(page).getByText("Dinner", { exact: true });
    const asked = chat(page).getByText("What's for dinner?", { exact: true });
    const reactions = page.getByRole("group", { name: "Reactions" }).getByRole("button");
    await expect(answered).toBeVisible();

    await answered.click({ button: "right" });
    await expect(reactions).toHaveCount(6);
    await expect(menuItems(page)).toHaveText(["Reply", "Copy"]);
    await menuItems(page).filter({ hasText: /^Copy$/u }).click();
    await expect.poll(() => clipboardText(page)).toBe("Dinner\nSoup\nBread");
    await expect(page.getByText("Message copied")).toBeVisible();

    await answered.click({ button: "right" });
    await page.getByRole("button", { name: "React with 🙏" }).click();
    await expect(page.getByRole("group", { name: "Reactions" })).toHaveCount(0);
    await expect(chat(page).getByText("🙏", { exact: true }), "the reaction under the answer").toHaveCount(1);
    await answered.click({ button: "right" });
    await expect(page.getByRole("button", { name: "React with 🙏" }), "the chosen reaction shows as chosen").toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");

    await asked.click({ button: "right" });
    await expect(menuItems(page)).toHaveText(["Reply", "Copy"]);
    await expect(reactions, "the person's own message has no reactions row").toHaveCount(0);
    await menuItems(page).filter({ hasText: "Reply" }).click();
    // Replying: the message box quotes it, with Stop replying.
    await expect(chat(page).getByRole("button", { name: "Stop replying" })).toBeVisible();
    await expect(asked, "the question, and the reply's quote of it").toHaveCount(2);

    const picture = chat(page).getByRole("button", { name: "Open picture: Cake" });
    await expect(picture).toBeVisible();
    await picture.click({ button: "right" });
    await expect(menuItems(page)).toHaveText(["Copy image", "Save image"]);
    await expect(reactions).toHaveCount(0);
    // Right-clicked again at once, before any timer the click on Save image left can run, the menu opens and stays open
    // once they have run: a menu item that closed the menu later, on a timer (Vuetify's own close on a click in a menu,
    // 40 ms on), closed the menu opened meanwhile (26 Nov). The clock holds the page's timers until both clicks are made,
    // from a moment just ahead of the page's, as it runs on meanwhile.
    await menuItems(page).filter({ hasText: "Save image" }).click({ trial: true });
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    const download = page.waitForEvent("download");
    await menuItems(page).filter({ hasText: "Save image" }).click();
    expect((await download).suggestedFilename(), "saved under its file's own name").toBe("cake.png");
    await picture.click({ button: "right" });
    await page.clock.runFor(200);
    await page.clock.resume();
    await menuItems(page).filter({ hasText: "Copy image" }).click();
    await skipPause(page, 5000, () => expect(page.getByText("Image copied")).toBeVisible({ timeout: 3_000 }));
    expect(await page.evaluate(async () => (await navigator.clipboard.read())[0].types)).toContain("image/png");
  });
});

// Where a message and its parts are on the page, by message id ("stamp-<id>" for the time above a message). The parts are
// read by their classes: the layout is of the message's own parts (its bubble, actions, picture, file name), which have
// no role of their own.
async function layout(page: Page, ids: string[]) {
  return page.evaluate((wanted) => {
    const box = (element: Element | Range | null) => {
      if (!element) return null;
      const { top, bottom, left, right, width, height } = element.getBoundingClientRect();
      return { top, bottom, left, right, width, height };
    };
    const words = (element: Element | null) => {
      if (!element) return null;
      const range = document.createRange();
      range.selectNodeContents(element);
      return box(range);
    };
    const timeline = document.querySelector(".mb-timeline") as Element;
    const parts = Object.fromEntries(wanted.map((id) => {
      const item = timeline.querySelector(`[data-message-id="${id}"]`) as Element;
      const quote = item.querySelector(".mb-bubble__quote") as HTMLElement | null;
      return [id, {
        item: box(item),
        message: box(item.querySelector(".mb-message")),
        bubble: box(item.querySelector(".mb-bubble")),
        actions: box(item.querySelector(".mb-actions")),
        failed: box(item.querySelector(".mb-message__failed")),
        retry: box(item.querySelector(".mb-timeline__retry")),
        picture: box(item.querySelector(".mb-bubble__picture")),
        fileName: box(item.querySelector(".mb-bubble__file-name")),
        stamp: words(item.querySelector(".mb-timeline__centred")),
        quoteCut: quote ? quote.scrollWidth > quote.clientWidth : null
      }];
    }));
    const root = document.documentElement;
    return { timeline: box(timeline), parts, sideways: root.scrollWidth > root.clientWidth + 1 };
  }, ids);
}

// A person's own messages keep their actions (hidden until hovered) beside the bubble at every width, as a bot's do,
// down to a 320 px phone. They wrapped onto a line of their own under a wide message on a phone, an empty band of about
// 38 px below it.
test("a person's own messages lay out inside the chat at 320, 390 and 1280 px, their actions beside the bubble and nothing under it", async ({ page }) => {
  await withBot(page, "Layout", async (made) => {
    const path = await upload(page, made, "cake.png", "image/png", await pictureBytes(page));
    const bigPath = await upload(page, made, "garden.png", "image/png", await pictureBytes(page, 480, 360));
    const wide = "A message wide enough to fill a phone's screen and more. ".repeat(3).trim();
    const ids = await seed(made, [
      ["text", "user", { text: "Hi" }, new Date(Date.now() - 3_600_000)],
      ["text", "user", { text: wide }],
      ["text", "user", { text: `https://example.com/${"averylongword".repeat(12)}` }],
      ["text", "user", { text: "Our cake", attachments: [{ name: "cake.png", type: "image/png", size: 1, path }] }],
      ["text", "user", { text: "Our garden", attachments: [{ name: "garden.png", type: "image/png", size: 1, path: bigPath }] }],
      ["text", "user", { text: "And this", replyTo: { text: wide } }],
      ["text", "user", { text: "The report", attachments: [{ name: "Quarterly_report_for_the_whole_family_budget_2026_final.pdf", type: "application/pdf", size: 120_000 }] }]
    ]);
    const [short, wideId, link, withPicture, withBigPicture, reply, report] = ids;
    // One load: each width is the same page, resized.
    await page.setViewportSize({ width: 320, height: 844 });
    await page.goto(`${HOME}?chat=${made.chat.id}`);
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      for (const id of ids) await expect(chat(page).locator(`[data-message-id="${id}"] .mb-bubble`)).toBeVisible();
      await expect.poll(() => chat(page).locator(".mb-bubble__picture").evaluateAll((images: HTMLImageElement[]) => images.map((image) => image.naturalWidth))).toEqual([160, 480]);
      const { timeline, parts, sideways } = await layout(page, [...ids, `stamp-${wideId}`]);
      expect(sideways, `nothing runs off the page's side at ${width} px`).toBe(false);
      for (const id of ids) {
        const { message, bubble, actions } = parts[id];
        expect(message!.bottom - bubble!.bottom, `nothing under message ${id} at ${width} px`).toBeLessThanOrEqual(1);
        expect(actions!.right, `its actions beside its bubble at ${width} px`).toBeLessThanOrEqual(bubble!.left);
        expect(actions!.top).toBeGreaterThanOrEqual(bubble!.top - 1);
        expect(actions!.bottom).toBeLessThanOrEqual(bubble!.bottom + 1);
        expect(actions!.left, `within the chat at ${width} px`).toBeGreaterThanOrEqual(timeline!.left - 1);
        expect(Math.abs(bubble!.right - timeline!.right), `at the chat's right at ${width} px`).toBeLessThanOrEqual(1);
      }
      expect(parts[short].bubble!.width, "a short message's bubble fits its words").toBeLessThan(60);
      expect(parts[short].bubble!.height, "on one line").toBeLessThan(40);
      expect(parts[link].bubble!.height, "a long link wraps inside its bubble").toBeGreaterThan(60);
      expect(parts[withPicture].picture!.width, "a small picture keeps its own size").toBe(160);
      // A big one is 240 px wide where there's room, and narrows with its bubble on the narrowest phones.
      const big = parts[withBigPicture];
      if (width === 320) expect(big.picture!.width, "a big picture narrows on a 320 px phone").toBeLessThan(240);
      else expect(big.picture!.width, `a big picture is 240 px wide at ${width} px`).toBe(240);
      expect(big.picture!.right, `a big picture stays inside its bubble at ${width} px`).toBeLessThanOrEqual(big.bubble!.right - 12);
      expect(parts[reply].quoteCut, "a long quoted line ends in an ellipsis").toBe(true);
      expect(parts[report].fileName!.right, "a long file name stays inside its bubble").toBeLessThanOrEqual(parts[report].bubble!.right);
      const stamp = parts[`stamp-${wideId}`].stamp!;
      expect(Math.abs(stamp.left + stamp.right - timeline!.left - timeline!.right) / 2, "the time after a gap is centred").toBeLessThanOrEqual(1);
      expect(stamp.bottom).toBeLessThanOrEqual(parts[wideId].item!.top);
    }
  });
});

test("a message not sent says Not sent. on a line of its own under its bubble, at its right, with nothing under it", async ({ page }) => {
  await withBot(page, "Unsent", async (made) => {
    const wide = "A message wide enough to fill a phone's screen and more. ".repeat(3).trim();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${HOME}?chat=${made.chat.id}`);
    await page.route(`**/api${HOME}/chats/${made.chat.id}/messages`, (route) => (route.request().method() === "POST"
      ? route.fulfill({ status: 400, contentType: "application/json", headers: { [MADE_UP]: "1" }, body: JSON.stringify({ error: "Pinned failure" }) })
      : route.fallback()));
    const composer = chat(page).getByRole("textbox", { name: `Message ${made.name}` });
    await composer.fill(wide);
    await composer.press("Enter");
    const failed = chat(page).locator("[data-message-id]").filter({ has: page.getByRole("button", { name: "Try again" }) });
    await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
    const failedId = String(await failed.getAttribute("data-message-id"));
    const { parts: { [failedId]: unsent } } = await layout(page, [failedId]);
    expect(unsent.failed!.top, "Not sent. under the bubble").toBeGreaterThanOrEqual(unsent.bubble!.bottom);
    expect(Math.abs(unsent.retry!.right - unsent.bubble!.right), "at its right").toBeLessThanOrEqual(1);
    expect(unsent.message!.bottom - unsent.failed!.bottom, "nothing under it").toBeLessThanOrEqual(1);
  });
});

test("the Library shows ages and hover cards, and a page opens, shares and is deleted after a confirmation", async ({ page }) => {
  await withBot(page, "Library", async (made) => {
    const pageText = "# Weekly plan\n\nSoup on Monday.\n";
    const pagePath = await upload(page, made, "weekly-plan.md", "text/markdown", Buffer.from(pageText));
    const picturePath = await upload(page, made, "cake.png", "image/png", await pictureBytes(page));
    // Made 3 hours and 5 days ago: each row's age is its message's (botLibrary.js), whole hours and days (itemAge).
    const hour = 3_600_000;
    await seed(made, [
      ["pictures", "bot", { images: [{ path: picturePath, title: "Cake", caption: "A cake" }] }, new Date(Date.now() - 3 * hour)],
      ["page", "bot", { title: "Weekly plan", path: pagePath, summary: "Meals for the week" }, new Date(Date.now() - 5 * 24 * hour)]
    ]);
    await openChat(page, made.name);
    await shell.chatChip(page, made.name).click();
    const details = shell.botCard(page, made.name);
    await details.getByRole("tab", { name: "Library" }).click();
    // A row of the Library: its Open button, which shows its name and age, with its "More for <name>" beside it.
    const row = (title: string) => details.getByRole("button", { name: `Open ${title}`, exact: true });
    await expect(row("Weekly plan").getByText("5d", { exact: true })).toBeVisible();
    await expect(row("Cake").getByText("3h", { exact: true })).toBeVisible();

    // Hovering a row shows its card: what it is, its bot, when, and for a page who can open it: one in the chat's
    // folder is for everyone who can open that chat (R6), here the direct chat named for its bot.
    await row("Weekly plan").hover();
    const hoverCard = page.getByRole("tooltip").filter({ hasText: "Weekly plan" });
    await expect(hoverCard).toBeVisible();
    for (const text of ["Page", "Weekly plan", made.name, `Everyone who can open “${made.name}”`]) await expect(hoverCard).toContainText(text);
    await page.mouse.move(0, 0);
    await expect(hoverCard).toBeHidden();

    // A picture's menu only pins; a page's opens, shares, pins and deletes. "…" works from the keyboard: Enter
    // opens its menu, the arrows reach its rows, and Escape closes it with focus back on "…". An arrow typed
    // straight after Enter, before the menu shows and can take focus, still reaches its first row.
    const cakeMore = details.getByRole("button", { name: "More for Cake" });
    // The menu's first row.
    const firstRow = menuItems(page).first();
    await expect(cakeMore).toHaveAttribute("aria-haspopup", "menu");
    await cakeMore.focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowDown");
    await expect(menuItems(page)).toHaveText(["Pin"]);
    await expect(cakeMore).toHaveAttribute("aria-expanded", "true");
    await expect(firstRow).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menuItems(page)).toHaveCount(0);
    await expect(cakeMore).toBeFocused();
    await expect(cakeMore).toHaveAttribute("aria-expanded", "false");
    // And an arrow pressed once the menu shows.
    await page.keyboard.press("Enter");
    await expect(firstRow).toBeVisible();
    await page.keyboard.press("ArrowDown");
    await expect(firstRow).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(cakeMore).toBeFocused();
    await details.getByRole("button", { name: "More for Weekly plan" }).click();
    await expect(menuItems(page)).toHaveText(["Open", "Share…", "Pin", "Delete"]);

    await menuItems(page).filter({ hasText: "Share…" }).click();
    const share = page.getByRole("dialog", { name: "Share “Weekly plan”" });
    await expect(share.getByText("Everyone who can open this chat", { exact: true })).toBeVisible();
    await expect(share.getByRole("radio"), "no choice of who: where it's kept says it").toHaveCount(0);
    await share.getByRole("button", { name: "Copy text" }).click();
    await expect.poll(() => clipboardText(page)).toBe(pageText);
    await expect(page.getByText("Page copied")).toBeVisible();
    const download = page.waitForEvent("download");
    await share.getByRole("link", { name: "Download" }).click();
    // The file's own name, which the server's answer gives it (Content-Disposition), over the link's "Weekly plan.md".
    expect((await download).suggestedFilename()).toBe("weekly-plan.md");
    await share.getByRole("button", { name: "Close" }).click();
    await expect(share).toBeHidden();

    // A right-click opens the same menu at the pointer; Open shows the page in place of the chat (D-74).
    await row("Weekly plan").click({ button: "right" });
    await menuItems(page).filter({ hasText: "Open" }).click();
    const viewer = page.getByRole("region", { name: "Page: Weekly plan" });
    await expect(viewer).toContainText("Soup on Monday.");
    await viewer.getByRole("button", { name: "Close page" }).click();
    await expect(viewer).toBeHidden();

    await details.getByRole("button", { name: "More for Weekly plan" }).click();
    await menuItems(page).filter({ hasText: "Delete" }).click();
    const confirm = shell.question(page, "Delete “Weekly plan”?");
    await expect(confirm).toBeVisible();
    await confirm.getByRole("button", { name: "Delete" }).click();
    await expect(row("Weekly plan")).toHaveCount(0);
    await expect(row("Cake")).toBeVisible();
    await expect(chat(page).getByRole("button", { name: "Page Weekly plan, deleted" }), "its card stays, marked deleted").toBeDisabled();
    const gone = await page.request.get(`/api${HOME}/files/content?path=${encodeURIComponent(pagePath)}&chat=${made.chat.id}&bot=${made.bot.id}`);
    expect(gone.status(), "its file is deleted").toBe(404);
  });
});
