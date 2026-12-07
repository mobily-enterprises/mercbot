import type { Page } from "@playwright/test";
import { connectTestDb, expect, expectRefusal, homeWithBen, openShell, seedChat, shell, test } from "./harness";

// A file attached in a chat opens to look at (D-114, 2026-12-07; the owner: "The attachment needs to be clickable to
// see a preview."), on the Test Preview target, in a home of each test's own with a second person, Ben Rossi. An image
// attached with the "+" button's Attach files shows its thumbnail in the message box at once; its card, "Preview <name>",
// opens it full size in the file viewer, which Esc, a click outside it and Close each close; a file with no preview
// says its kind and size, with Download; the card's cross only takes the file away. Sent, the picture in the message
// opens the same viewer. At 1280 and 390 px.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/attachment-preview.spec.ts
test.use({ apiGuard: true });

const POSTER = "WoDC7 Freo poster - for sharing.png";
// A 2 by 2 PNG, red.
const PICTURE = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==", "base64");

const cards = (page: Page) => shell.chat(page).locator(".mb-composer__files .mb-file-card");
const viewer = (page: Page, name: string) => page.getByRole("dialog", { name });

/** Attaches files with the "+" button's Attach files, as a person does, and waits until each is up. */
async function attachWithPlus(page: Page, files: Array<{ name: string; mimeType: string; buffer: Buffer }>) {
  const chooser = page.waitForEvent("filechooser");
  await shell.chat(page).getByRole("button", { name: "Add files and more" }).click();
  await page.locator(".v-overlay--active").getByText("Attach files", { exact: true }).click();
  await (await chooser).setFiles(files);
  for (const file of files) await expect(shell.chat(page).getByRole("button", { name: `Preview ${file.name}` })).not.toHaveAttribute("aria-disabled", "true");
}

for (const width of [1280, 390]) {
  test(`at ${width} px, an attached image shows its thumbnail, opens to look at before and after it's sent, and its cross only removes`, async ({ page }) => {
    const knex = connectTestDb();
    let home: Awaited<ReturnType<typeof homeWithBen>> | null = null;
    try {
      await page.setViewportSize({ width, height: width > 600 ? 800 : 844 });
      home = await homeWithBen(page, knex);
      const garden = await seedChat(knex, { homeId: home.homeId, title: `Garden ${home.stamp}`, people: [home.owner, home.ben] });
      await openShell(page, `?chat=${garden.id}`, home.path);
      await attachWithPlus(page, [
        { name: POSTER, mimeType: "image/png", buffer: PICTURE },
        { name: "notes.zip", mimeType: "application/zip", buffer: Buffer.from("not really a zip") }
      ]);

      // The image's card shows the picture itself, made on this device; the other its kind's icon.
      await expect(cards(page).nth(0).locator("img.mb-file-card__thumb")).toHaveAttribute("src", /^blob:/u);
      await expect(cards(page).nth(1).locator("img")).toHaveCount(0);

      // Its card opens it full size; Esc, a click outside it and Close each close it.
      const open = shell.chat(page).getByRole("button", { name: `Preview ${POSTER}` });
      await open.click();
      await expect(viewer(page, POSTER).locator("img.mb-viewer__picture")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(viewer(page, POSTER)).toHaveCount(0);
      await open.focus();
      await page.keyboard.press("Enter");
      await expect(viewer(page, POSTER).locator("img.mb-viewer__picture")).toBeVisible();
      const size = page.viewportSize()!;
      await page.mouse.click(4, size.height - 4);
      await expect(viewer(page, POSTER)).toHaveCount(0);
      await open.click();
      await viewer(page, POSTER).getByRole("button", { name: "Close" }).click();
      await expect(viewer(page, POSTER)).toHaveCount(0);

      // A file with no preview says what it is, with Download: the server has none for it.
      expectRefusal(`415 GET /api${home.path}/files/preview?path=%2Ffiles%2Fchat%2FUploads%2Fnotes.zip&chat=${garden.id}`);
      await shell.chat(page).getByRole("button", { name: "Preview notes.zip" }).click();
      await expect(viewer(page, "notes.zip").locator(".mb-viewer__meta")).toHaveText("ZIP · 16 B");
      await expect(viewer(page, "notes.zip").getByText("Download notes.zip")).toBeVisible();
      await page.keyboard.press("Escape");

      // The cross only takes the file away.
      await shell.chat(page).getByRole("button", { name: "Remove notes.zip" }).click();
      await expect(cards(page).locator(".mb-file-card__name")).toHaveText([POSTER]);
      await expect(page.getByRole("dialog")).toHaveCount(0);

      // Sent, the picture in the message opens the same viewer.
      await shell.composer(page).fill("the poster");
      await shell.chat(page).getByRole("button", { name: "Send message" }).click();
      await expect(cards(page)).toHaveCount(0);
      const sent = shell.chat(page).locator("[data-message-id]").filter({ hasText: "the poster" }).last();
      await sent.getByRole("button", { name: `Preview ${POSTER}` }).click();
      await expect(viewer(page, POSTER).locator("img.mb-viewer__picture")).toBeVisible();
      await viewer(page, POSTER).getByRole("button", { name: "Close" }).click();
      await expect(viewer(page, POSTER)).toHaveCount(0);
    } finally {
      await home?.remove();
      await knex.destroy();
    }
  });
}
