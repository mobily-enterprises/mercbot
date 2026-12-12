import type { Locator, Page } from "@playwright/test";
import { attachWithPlus, connectTestDb, expect, homeWithBen, openShell, seedChat, shell, test } from "./harness";

// Files dragged over a chat (D-114, 2026-12-07), on the Test Preview target, in a home of each test's own with a second
// person, Ben Rossi. Files dragged from the computer over a chat show its drop zone ("Drop to add to this chat");
// dropped, they're attached in the message box as the "+" button's Attach files attaches them, and go with the message;
// text dragged over it shows nothing; an archived chat's zone says "You can't add files to this chat" and nothing goes
// up; a file dropped outside the chat leaves the page where it was. The drags are the browser's own events, dispatched
// with a DataTransfer holding real files, as a drag from the computer brings them. At 1280 px, and at 390 px what varies
// with the width: the zone over the chat, and a drop outside it.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/chat-drop.spec.ts
test.use({ apiGuard: true });

const DROP = "Drop to add to this chat";
const REFUSED = "You can't add files to this chat";

/**
 * Dispatches `types` of drag events on `target`, carrying `files` ({ name, text }) or, with none, dragged text, as one
 * drag: what each event's default was left as (true: something took it).
 */
function drag(target: Locator, types: string[], files: Array<{ name: string; text: string }> = []) {
  return target.evaluate((element, { types, files }) => {
    const data = new DataTransfer();
    if (files.length) for (const file of files) data.items.add(new File([file.text], file.name, { type: "text/plain" }));
    else data.setData("text/plain", "a few words");
    return types.map((type) => {
      const event = new DragEvent(type, { bubbles: true, cancelable: true, composed: true, dataTransfer: data });
      element.dispatchEvent(event);
      return event.defaultPrevented;
    });
  }, { types, files });
}

const FILES = [{ name: "beds.md", text: "# Beds\n- tomatoes\n" }, { name: "seeds.txt", text: "basil, chard\n" }];
/** The chat's drop zone, by its line, which shows once and is said once. */
const zone = (page: Page) => shell.chat(page).getByText(new RegExp(`^(${DROP}|${REFUSED})$`, "u"));
/** The files waiting in the message box, by name: each card's cross is "Remove <name>". */
const waiting = (page: Page) => shell.chat(page).getByRole("button", { name: /^Remove /u })
  .evaluateAll((crosses) => crosses.map((cross) => String(cross.getAttribute("aria-label")).replace(/^Remove /u, "")));
/** A waiting file's size, on its card ("Preview <name>"). */
const sizeOf = (page: Page, name: string, size: string) => shell.chat(page).getByRole("button", { name: `Preview ${name}` }).getByText(size, { exact: true });

test("files dropped on a chat are attached as the + button attaches them, and go with the message", async ({ page }) => {
  const knex = connectTestDb();
  let home: Awaited<ReturnType<typeof homeWithBen>> | null = null;
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    home = await homeWithBen(page, knex);
    const garden = await seedChat(knex, { homeId: home.homeId, title: `Garden ${home.stamp}`, people: [home.owner, home.ben] });
    await openShell(page, `?chat=${garden.id}`, home.path);
    await expect(shell.composer(page)).toBeVisible();
    const address = page.url();

    // Text dragged over the chat shows nothing, and is left to the browser.
    expect(await drag(shell.chat(page), ["dragenter", "dragover"])).toEqual([false, false]);
    await expect(zone(page)).toHaveCount(0);

    // Files dragged over it show the zone, which goes when the drag leaves the window.
    expect(await drag(shell.chat(page), ["dragenter", "dragover"], FILES)).toEqual([true, true]);
    await expect(zone(page)).toHaveText(DROP);
    await drag(shell.chat(page), ["dragleave"], FILES);
    await expect(zone(page)).toHaveCount(0);

    // Dropped, both go up into the chat's folder and show in the message box, beside one the + button attached.
    await attachWithPlus(page, [{ name: "plan.txt", mimeType: "text/plain", buffer: Buffer.from("dig, sow, water\n") }]);
    await expect(sizeOf(page, "plan.txt", "16 B")).toBeVisible();
    await expect.poll(() => waiting(page)).toEqual(["plan.txt"]);
    await drag(shell.chat(page), ["dragenter", "dragover"], FILES);
    await expect(zone(page)).toBeVisible();
    expect(await drag(shell.chat(page), ["drop"], FILES)).toEqual([true]);
    await expect(zone(page)).toHaveCount(0);
    await expect.poll(() => waiting(page)).toEqual(["plan.txt", "beds.md", "seeds.txt"]);
    for (const [name, size] of [["plan.txt", "16 B"], ["beds.md", "18 B"], ["seeds.txt", "13 B"]]) await expect(sizeOf(page, name, size)).toBeVisible();
    await expect(shell.composer(page)).toBeFocused();
    await shell.composer(page).fill("the garden's plans");
    const send = shell.chat(page).getByRole("button", { name: "Send message" });
    await expect(send).toBeEnabled();
    await send.click();
    await expect.poll(() => waiting(page)).toEqual([]);
    await expect.poll(async () => {
      const sent = await knex("messages").where({ conversation_id: garden.id, role: "user", kind: "text" }).orderBy("id").first();
      return sent?.body.attachments.map((file: { path: string }) => file.path) ?? null;
    }).toEqual(["/files/chat/Uploads/plan.txt", "/files/chat/Uploads/beds.md", "/files/chat/Uploads/seeds.txt"]);

    // A file dropped outside the chat (on the sidebar's place) leaves the page where it was.
    expect(await drag(shell.sidebar(page), ["dragover", "drop"], FILES)).toEqual([true, true]);
    await expect(page).toHaveURL(address);
    await expect(shell.composer(page)).toBeVisible();

    // At a phone's width (the page resized in place), what varies with it: the zone shows over the chat, which fills
    // the screen, and goes when the drag leaves; a file dropped on the page itself leaves it where it was.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(shell.composer(page)).toBeVisible();
    expect(await drag(shell.chat(page), ["dragenter", "dragover"], FILES)).toEqual([true, true]);
    await expect(zone(page)).toHaveText(DROP);
    await drag(shell.chat(page), ["dragleave"], FILES);
    await expect(zone(page)).toHaveCount(0);
    expect(await drag(page.locator("body"), ["dragover", "drop"], FILES)).toEqual([true, true]);
    await expect(page).toHaveURL(address);
    await expect(shell.composer(page)).toBeVisible();
  } finally {
    await home?.remove();
    await knex.destroy();
  }
});

test("files dragged over an archived chat are refused there, and nothing goes up", async ({ page }) => {
  const knex = connectTestDb();
  let home: Awaited<ReturnType<typeof homeWithBen>> | null = null;
  try {
    await page.setViewportSize({ width: 1280, height: 800 });
    home = await homeWithBen(page, knex);
    const shed = await seedChat(knex, { homeId: home.homeId, title: `Shed ${home.stamp}`, people: [home.owner, home.ben] });
    await knex("conversations").where({ id: shed.id }).update({ archived_at: new Date(), archived_by: home.owner });
    await openShell(page, `?chat=${shed.id}`, home.path);
    await expect(shell.chat(page).getByText("This chat is archived, so it's read-only.")).toBeVisible();
    const uploads: string[] = [];
    page.on("request", (request) => {
      if (new URL(request.url()).pathname.endsWith("/files/upload")) uploads.push(request.url());
    });
    await drag(shell.chat(page), ["dragenter", "dragover"], FILES);
    await expect(zone(page)).toHaveText(REFUSED);
    expect(await drag(shell.chat(page), ["drop"], FILES)).toEqual([true]);
    await expect(zone(page)).toHaveCount(0);
    expect(await waiting(page)).toEqual([]);
    expect(uploads).toEqual([]);
  } finally {
    await home?.remove();
    await knex.destroy();
  }
});
