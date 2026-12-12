import type { Page } from "@playwright/test";
import { attachWithPlus, connectTestDb, expect, expectRefusal, homeWithBen, openShell, seedChat, shell, test } from "./harness";

// A file attached in a chat opens to look at (D-114, 2026-12-07; the owner: "The attachment needs to be clickable to
// see a preview."), on the Test Preview target, in a home of the test's own with a second person, Ben Rossi. An image
// attached with the "+" button's Attach files shows its thumbnail in the message box at once; its card, "Preview <name>",
// opens it full size in the file viewer, which Esc, a click outside it and Close each close; a file with no preview
// says its kind and size, with Download; the card's cross only takes the file away. Sent, the picture in the message
// opens the same viewer. At 1280 px, and at 390 px what varies with the width: the card's picture, the viewer and a
// click outside it.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/attachment-preview.spec.ts
test.use({ apiGuard: true });

const POSTER = "WoDC7 Freo poster - for sharing.png";
// A 2 by 2 PNG, red.
const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==", "base64");

// A file waiting in the message box: its card ("Preview <name>") with its cross ("Remove <name>").
const removers = (page: Page) => shell.chat(page).getByRole("button", { name: /^Remove /u });
const viewer = (page: Page, name: string) => page.getByRole("dialog", { name });

test("an attached image shows its thumbnail, opens to look at before and after it's sent, and its cross only removes", async ({ page }) => {
  const knex = connectTestDb();
  let home: Awaited<ReturnType<typeof homeWithBen>> | null = null;
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    home = await homeWithBen(page, knex);
    const garden = await seedChat(knex, { homeId: home.homeId, title: `Garden ${home.stamp}`, people: [home.owner, home.ben] });
    await openShell(page, `?chat=${garden.id}`, home.path);
    await attachWithPlus(page, [
      { name: POSTER, mimeType: "image/png", buffer: PICTURE },
      { name: "notes.zip", mimeType: "application/zip", buffer: Buffer.from("not really a zip") }
    ]);

    // The image's card shows the picture itself, made on this device; the other its kind's icon.
    const open = shell.chat(page).getByRole("button", { name: `Preview ${POSTER}` });
    await expect(open.locator("img")).toHaveAttribute("src", /^blob:/u);
    await expect(shell.chat(page).getByRole("button", { name: "Preview notes.zip" }).locator("img")).toHaveCount(0);

    // Its card opens it full size; Esc, a click outside it and Close each close it.
    await open.click();
    await expect(viewer(page, POSTER).getByRole("img", { name: POSTER })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(viewer(page, POSTER)).toHaveCount(0);
    await open.focus();
    await page.keyboard.press("Enter");
    await expect(viewer(page, POSTER).getByRole("img", { name: POSTER })).toBeVisible();
    const size = page.viewportSize()!;
    await page.mouse.click(4, size.height - 4);
    await expect(viewer(page, POSTER)).toHaveCount(0);
    await open.click();
    await viewer(page, POSTER).getByRole("button", { name: "Close" }).click();
    await expect(viewer(page, POSTER)).toHaveCount(0);

    // At a phone's width (the page resized in place), the part that varies: the card shows its picture, opens it full
    // size, and a click outside it closes it. The rest is the same at both widths, and done once, here.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(open.locator("img")).toHaveAttribute("src", /^blob:/u);
    await expect(open).toBeVisible();
    await open.click();
    await expect(viewer(page, POSTER).getByRole("img", { name: POSTER })).toBeVisible();
    await page.mouse.click(4, page.viewportSize()!.height - 4);
    await expect(viewer(page, POSTER)).toHaveCount(0);

    // A file with no preview says what it is, with Download: the server has none for it.
    expectRefusal(`415 GET /api${home.path}/files/preview?path=%2Ffiles%2Fchat%2FUploads%2Fnotes.zip&chat=${garden.id}`);
    await shell.chat(page).getByRole("button", { name: "Preview notes.zip" }).click();
    await expect(viewer(page, "notes.zip").getByText("ZIP · 16 B", { exact: true })).toBeVisible();
    await expect(viewer(page, "notes.zip").getByText("Download notes.zip")).toBeVisible();
    await page.keyboard.press("Escape");

    // The cross only takes the file away.
    await shell.chat(page).getByRole("button", { name: "Remove notes.zip" }).click();
    await expect(removers(page)).toHaveAccessibleName(`Remove ${POSTER}`);
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // Sent, the picture in the message opens the same viewer.
    await shell.composer(page).fill("the poster");
    await shell.chat(page).getByRole("button", { name: "Send message" }).click();
    await expect(removers(page)).toHaveCount(0);
    await expect(shell.chat(page).getByText("the poster", { exact: true })).toBeVisible();
    // The message box holds no file now: the one card left is the sent message's.
    await shell.chat(page).getByRole("button", { name: `Preview ${POSTER}` }).click();
    await expect(viewer(page, POSTER).getByRole("img", { name: POSTER })).toBeVisible();
    await viewer(page, POSTER).getByRole("button", { name: "Close" }).click();
    await expect(viewer(page, POSTER)).toHaveCount(0);
  } finally {
    await home?.remove();
    await knex.destroy();
  }
});
