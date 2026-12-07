import { connectTestDb, expect, HOME, openShell, seedChat, shell, test, type Page } from "./harness";

// The small live picture of a chat's computer beside the chats (D-185, amended 2026-12-07; the owner: a live "peek" while
// chatting), on the Test Preview's stand-in computers, at 1280 and 390 px. Watch small on the chat's Computer tab opens
// it straight to the small picture, watching; the person keeps typing in the message box, whose focus and words stay;
// the picture never covers the message box, in any corner; it's dragged by its bar to the corner nearest where it's let
// go, and moved by its bar's arrow keys, the corner remembered in the tab; Restore brings it full size and Minimise
// back; it stays open through a turn of the chat, shows again when the page is opened again, and once closed doesn't.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/computer-peek.spec.ts

// The small picture: the live view's region (Chat details' Computer tab is a region of the same name).
const peek = (page: Page) => page.getByRole("region", { name: "This chat's computer" }).and(page.locator(".mb-live--mini"));

/** Whether the small picture's box and the message box's overlap. */
const overlaps = (page: Page) => page.evaluate(() => {
  const a = document.querySelector(".mb-live--mini")!.getBoundingClientRect();
  const b = document.querySelector(".mb-composer")!.getBoundingClientRect();
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
});

/** The corner the small picture is in, by its class. */
const corner = (page: Page) => page.evaluate(() => [...document.querySelector(".mb-live--mini")!.classList]
  .find((name) => /^mb-live--(top|bottom)-(left|right)$/u.test(name))?.replace("mb-live--", ""));

for (const width of [1280, 390]) {
  test(`at ${width} px, the chat's computer watched small keeps the message box typing and clear, moves corner to corner, enlarges, closes, and shows again with its chat`, async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 800 });
    const knex = connectTestDb();
    let chatId = "";
    try {
      const home = await knex("workspaces").where({ slug: HOME.split("/").pop() }).first();
      const homeId = String(home.id);
      const me = String(home.owner_user_id);
      const otto = String((await knex("bots").where({ workspace_id: homeId, name: "Otto" }).first()).id);
      const title = `Peek ${width} ${Date.now().toString(36)}`;
      chatId = (await seedChat(knex, { homeId, title, people: [me], bots: [otto], madeBy: me })).id;

      await openShell(page, `?chat=${chatId}`);
      await shell.chat(page).getByRole("button", { name: `${title} details`, exact: true }).click();
      const details = shell.details(page, "Chat details");
      await details.getByRole("tab", { name: "Computer", exact: true }).click();
      await details.getByRole("button", { name: "Watch small", exact: true }).click();
      await expect(peek(page)).toBeVisible();
      await expect(peek(page).locator(".mb-live__mini-bar .mb-live__whose")).toHaveText("Watching");
      await expect(page.getByRole("dialog", { name: "This chat's computer" })).toHaveCount(0);
      // Details put away (Escape, as on a phone it covers the chat), the small picture stays.
      await page.keyboard.press("Escape");
      await expect(details).toBeHidden();
      await expect(peek(page)).toBeVisible();

      // The person keeps typing: the message box keeps its focus and its words while the picture shows.
      const composer = shell.composer(page);
      await composer.click();
      await page.keyboard.type("Still typing while it works");
      await expect(composer).toBeFocused();
      await expect(composer).toHaveValue("Still typing while it works");
      expect(await corner(page)).toBe("top-right");
      expect(await overlaps(page), "top right, clear of the message box").toBe(false);

      // Dragged by its bar to the bottom left of the chats: there, above the message box.
      const bar = peek(page).getByRole("button", { name: "Move the small view: drag it, or use the arrow keys" });
      const from = (await bar.boundingBox())!;
      const frame = await page.evaluate(() => {
        const box = (document.querySelector(".mb-live--mini") as HTMLElement).offsetParent!.getBoundingClientRect();
        return { left: box.left, top: box.top, width: box.width, height: box.height };
      });
      await page.mouse.move(from.x + 20, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(frame.left + frame.width * 0.2, frame.top + frame.height * 0.8, { steps: 8 });
      await page.mouse.up();
      expect(await corner(page)).toBe("bottom-left");
      expect(await overlaps(page), "bottom left, clear of the message box").toBe(false);
      // Its bar's arrow keys: Right to the bottom right, Up to the top right.
      await bar.focus();
      await page.keyboard.press("ArrowRight");
      expect(await corner(page)).toBe("bottom-right");
      expect(await overlaps(page), "bottom right, clear of the message box").toBe(false);
      await page.keyboard.press("ArrowUp");
      expect(await corner(page)).toBe("top-right");
      await page.keyboard.press("ArrowLeft");
      expect(await page.evaluate(() => sessionStorage.getItem("mercbot.peek.corner"))).toBe("\"top-left\"");

      // Restore brings it full size; Minimise puts it back in its corner.
      await peek(page).getByRole("button", { name: "Restore the live view" }).click();
      const full = page.getByRole("dialog", { name: "This chat's computer" });
      await expect(full).toBeVisible();
      await full.getByRole("button", { name: "Minimise the live view" }).click();
      await expect(peek(page)).toBeVisible();
      expect(await corner(page)).toBe("top-left");

      // A turn of the chat: the person's message goes, and the picture stays.
      await composer.click();
      await page.keyboard.press("Enter");
      const sent = page.locator(".mb-bubble", { hasText: "Still typing while it works" });
      await expect(sent).toBeVisible();
      await expect(peek(page)).toBeVisible();

      // Opened again, the chat shows it again, in its corner; once closed, it doesn't.
      await page.reload();
      await expect(peek(page)).toBeVisible();
      expect(await corner(page)).toBe("top-left");
      await peek(page).getByRole("button", { name: "Close the live view" }).click();
      await expect(peek(page)).toHaveCount(0);
      await page.reload();
      await expect(sent).toBeVisible();
      await expect(peek(page)).toHaveCount(0);
    } finally {
      if (page.url() !== "about:blank") await page.goto("about:blank");
      if (chatId) await knex("conversations").where({ id: chatId }).del();
      await knex.destroy();
    }
  });
}
