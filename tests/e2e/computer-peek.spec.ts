import { connectTestDb, expect, HOME, openShell, seedChat, shell, test, type Page } from "./harness";

// The small live picture of a chat's computer beside the chats (D-185, amended 2026-12-07; the owner: a live "peek" while
// chatting), on the Test Preview's stand-in computers, at 1280 and 390 px. Watch small on the chat's Computer tab opens
// it straight to the small picture, watching; the person keeps typing in the message box, whose focus and words stay;
// the picture never covers the message box, in any corner; it's dragged by its bar to the corner nearest where it's let
// go, and moved by its bar's arrow keys, the corner remembered in the tab; Restore brings it full size and Minimise
// back; it stays open through a turn of the chat, shows again when the page is opened again, and once closed doesn't
// (those two the same at every width: at 1280 px only).
// Run with: vibe64-helper playwright --target test-app test tests/e2e/computer-peek.spec.ts

test.use({ apiGuard: true });

const TYPED = "Still typing while it works";

// The small picture: the live view's region with Restore (Chat details' Computer tab is a region of the same name, and the
// full-size view a dialog of it).
const peek = (page: Page) => page.getByRole("region", { name: "This chat's computer" }).filter({ has: page.getByRole("button", { name: "Restore the live view" }) });

/** Whether the small picture's box and the message box's (its field, buttons and files) overlap. */
const overlaps = async (page: Page) => {
  const a = (await peek(page).boundingBox())!;
  const b = (await shell.chat(page).getByRole("group", { name: "Message box", exact: true }).boundingBox())!;
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
};

/** The corner the small picture is in, as it shows: its middle against the middle of the area it moves in. */
const corner = (page: Page) => peek(page).evaluate((element: HTMLElement) => {
  const box = element.getBoundingClientRect();
  const area = element.offsetParent!.getBoundingClientRect();
  const [middle, centre] = [box.top + box.height / 2, area.top + area.height / 2];
  return `${middle < centre ? "top" : "bottom"}-${box.left + box.width / 2 < area.left + area.width / 2 ? "left" : "right"}`;
});

/**
 * A chat of the test's own with the fixtures' bot Otto, open at `width`, its computer watched small from Chat details'
 * Computer tab, and Details put away (Escape, as on a phone it covers the chat). Resolves with the chat's id.
 */
async function watchingSmall(page: Page, knex: ReturnType<typeof connectTestDb>, width: number) {
  await page.setViewportSize({ width, height: 800 });
  const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
  const homeId = String(home.id);
  const me = String(home.owner_user_id);
  const otto = String((await knex("bots").where({ workspace_id: homeId, name: "Otto" }).first()).id);
  const title = `Peek ${width} ${Date.now().toString(36)}`;
  const chatId = String((await seedChat(knex, { homeId, title, people: [me], bots: [otto], madeBy: me })).id);
  await openShell(page, `?chat=${chatId}`);
  await shell.chatChip(page, title).click();
  const details = shell.details(page, "Chat details");
  await details.getByRole("tab", { name: "Computer", exact: true }).click();
  await details.getByRole("button", { name: "Watch small", exact: true }).click();
  // The computer is off: Watch asks to turn it on first (D-336).
  await page.getByRole("dialog", { name: "Turn it on to watch?" }).getByRole("button", { name: "Turn on", exact: true }).click();
  await expect(peek(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  return chatId;
}

/** Types into the message box, as the person keeps typing while the picture shows. */
async function typeInComposer(page: Page) {
  const composer = shell.composer(page);
  await composer.click();
  await page.keyboard.type(TYPED);
  return composer;
}

for (const width of [1280, 390]) {
  test.describe(`at ${width} px`, () => {
    let knex: ReturnType<typeof connectTestDb>;
    let chatId = "";
    test.beforeEach(() => {
      knex = connectTestDb();
      chatId = "";
    });
    test.afterEach(async ({ page }) => {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      if (chatId) await knex("conversations").where({ id: chatId }).del();
      await knex.destroy();
    });

    test("Watch small opens the chat's computer small and watching, and it stays as Details are put away", async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
      const me = String(home.owner_user_id);
      const otto = String((await knex("bots").where({ workspace_id: home.id, name: "Otto" }).first()).id);
      const title = `Peek ${width} ${Date.now().toString(36)}`;
      chatId = String((await seedChat(knex, { homeId: String(home.id), title, people: [me], bots: [otto], madeBy: me })).id);
      await openShell(page, `?chat=${chatId}`);
      await shell.chatChip(page, title).click();
      const details = shell.details(page, "Chat details");
      await details.getByRole("tab", { name: "Computer", exact: true }).click();
      await details.getByRole("button", { name: "Watch small", exact: true }).click();
      // The computer is off: Watch asks to turn it on first (D-336).
      await page.getByRole("dialog", { name: "Turn it on to watch?" }).getByRole("button", { name: "Turn on", exact: true }).click();
      await expect(peek(page)).toBeVisible();
      // What the person is doing with it, on its bar (the screen under it says so too, for a screen reader).
      await expect(peek(page).getByRole("button", { name: "Move the small view: drag it, or use the arrow keys" })).toContainText("Watching");
      await expect(page.getByRole("dialog", { name: "This chat's computer" })).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(details).toBeHidden();
      await expect(peek(page)).toBeVisible();
    });

    test("while the small picture shows, the message box keeps its focus and words, uncovered at the top right", async ({ page }) => {
      chatId = await watchingSmall(page, knex, width);
      const composer = await typeInComposer(page);
      await expect(composer).toBeFocused();
      await expect(composer).toHaveValue(TYPED);
      expect(await corner(page)).toBe("top-right");
      expect(await overlaps(page), "top right, clear of the message box").toBe(false);
    });

    test("the small picture goes to the corner nearest where its bar is dragged, clear of the message box", async ({ page }) => {
      chatId = await watchingSmall(page, knex, width);
      const bar = peek(page).getByRole("button", { name: "Move the small view: drag it, or use the arrow keys" });
      const from = (await bar.boundingBox())!;
      const frame = await peek(page).evaluate((element: HTMLElement) => {
        const box = element.offsetParent!.getBoundingClientRect();
        return { left: box.left, top: box.top, width: box.width, height: box.height };
      });
      await page.mouse.move(from.x + 20, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(frame.left + frame.width * 0.2, frame.top + frame.height * 0.8, { steps: 8 });
      await page.mouse.up();
      expect(await corner(page)).toBe("bottom-left");
      expect(await overlaps(page), "bottom left, clear of the message box").toBe(false);
    });

    test("the small picture's bar moves it corner to corner by the arrow keys, clear of the message box, the corner kept in the tab", async ({ page }) => {
      chatId = await watchingSmall(page, knex, width);
      const bar = peek(page).getByRole("button", { name: "Move the small view: drag it, or use the arrow keys" });
      await bar.focus();
      await page.keyboard.press("ArrowDown");
      expect(await corner(page)).toBe("bottom-right");
      expect(await overlaps(page), "bottom right, clear of the message box").toBe(false);
      await page.keyboard.press("ArrowLeft");
      expect(await corner(page)).toBe("bottom-left");
      expect(await overlaps(page), "bottom left, clear of the message box").toBe(false);
      await page.keyboard.press("ArrowUp");
      expect(await corner(page)).toBe("top-left");
      expect(await page.evaluate(() => sessionStorage.getItem("mercbot.peek.corner"))).toBe("\"top-left\"");
      await page.keyboard.press("ArrowRight");
      expect(await corner(page)).toBe("top-right");
      expect(await page.evaluate(() => sessionStorage.getItem("mercbot.peek.corner"))).toBe("\"top-right\"");
    });

    test("Restore brings the small picture full size, and Minimise puts it back in its corner", async ({ page }) => {
      chatId = await watchingSmall(page, knex, width);
      await peek(page).getByRole("button", { name: "Move the small view: drag it, or use the arrow keys" }).focus();
      await page.keyboard.press("ArrowLeft");
      expect(await corner(page)).toBe("top-left");
      await peek(page).getByRole("button", { name: "Restore the live view" }).click();
      const full = page.getByRole("dialog", { name: "This chat's computer" });
      await expect(full).toBeVisible();
      await expect(peek(page)).toHaveCount(0);
      await full.getByRole("button", { name: "Make small" }).click();
      await expect(peek(page)).toBeVisible();
      await expect(full).toHaveCount(0);
      expect(await corner(page)).toBe("top-left");
    });

    // A turn of the chat and the page opened again are the same at every width (where the picture is kept is the tab's,
    // and its corner is read as it shows, checked at both above): once, at a computer's.
    if (width === 1280) {
      test("the small picture stays open through a turn of the chat", async ({ page }) => {
        chatId = await watchingSmall(page, knex, width);
        const composer = await typeInComposer(page);
        await page.keyboard.press("Enter");
        await expect(composer).toHaveValue("");
        await expect(shell.chat(page).getByText(TYPED, { exact: true })).toBeVisible();
        await expect(peek(page)).toBeVisible();
      });

      test("the small picture shows again, in its corner, when the chat is opened again, until it's closed", async ({ page }) => {
        chatId = await watchingSmall(page, knex, width);
        await peek(page).getByRole("button", { name: "Move the small view: drag it, or use the arrow keys" }).focus();
        await page.keyboard.press("ArrowLeft");
        expect(await corner(page)).toBe("top-left");
        await page.reload();
        await expect(peek(page)).toBeVisible();
        expect(await corner(page)).toBe("top-left");
        await peek(page).getByRole("button", { name: "Close the live view" }).click();
        await expect(peek(page)).toHaveCount(0);
        await page.reload();
        await expect(shell.composer(page)).toBeVisible();
        await expect(peek(page)).toHaveCount(0);
      });
    }
  });
}
