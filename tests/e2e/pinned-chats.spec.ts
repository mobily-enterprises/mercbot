import type { Knex } from "knex";
import type { TestInfo } from "@playwright/test";
import { answered, cleanupAfterEach, connectTestDb, expect, focusRing, homeApi, homeWithBen, keepsShots, openShell, seedChat, seedMessage, shell, test, textContrast, type Page, keepShot } from "./harness";

// Pinned rooms in the sidebar (D-112, D-135, D-189, D-207), on the Test Preview target, in a home of each test's own.
// The person's pinned rooms are in Rooms, under the everyone chat and above every other room: each a row like any other,
// a Rooms row's height and width, with its face, its whole name, its pin mark and its marks, in pin order whatever comes
// in. A pinned row opens its chat, shows it selected, has a pinned chat's menu, drags to reorder the pins (the new order
// shown as it goes, the list marked as where it drops), takes the keyboard's focus with a ring, and works in the phone's
// drawer. The home's everyone chat is the first row under Rooms, with a pin mark, never dragged. Pinned rooms leave no
// Pinned chats block at the top: that's for pinned chats with people and bots (shell.spec.ts). A room's Move to, in its menu, shows the person's sections beside
// the menu, which stays open, and a section picked there closes both and files the room in it. Screenshots of 1, 2 and 4 pins, light and dark, desktop and
// phone (390 by 844), are the output. Each test deletes the home and the person it makes; three that only read share
// one, deleted after them.
// Run with: vibe64-helper playwright --target test-app npm-run test:e2e -- tests/e2e/pinned-chats.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

type Home = Awaited<ReturnType<typeof homeWithBen>>;
type Room = { id: string; title: string };

const topBlock = (page: Page) => shell.sidebar(page).getByRole("region", { name: "Pinned chats" });
// Rooms' pinned list: the everyone chat, then the pinned rooms.
const pinnedBlock = (page: Page) => shell.section(page, "Rooms").getByRole("list", { name: "Pinned rooms", exact: true });
// Each pinned row's name, in order, the everyone chat's first when the home has one: none of them has a mark here, so its
// accessible name is its name.
const pinnedNames = (page: Page) => pinnedBlock(page).getByRole("button").evaluateAll((rows) => rows.map((row) => row.getAttribute("aria-label")));
const pinnedRow = (page: Page, title: string) => pinnedBlock(page).getByRole("button", { name: title, exact: true });
const pinMark = (row: ReturnType<Page["locator"]>) => row.getByLabel("Pinned", { exact: true });
const roomsRows = (page: Page) => shell.section(page, "Rooms").getByRole("listitem").getByRole("button");
const roomRow = (page: Page, title: string) => shell.section(page, "Rooms").getByRole("button", { name: title, exact: true });

async function box(target: ReturnType<Page["locator"]>) {
  const found = await target.boundingBox();
  expect(found, "it's laid out").toBeTruthy();
  return found!;
}

/**
 * A home of the test's own (homeWithBen) with a room for each of `pins`, pinned in that order by the owner, and the
 * unpinned rooms Garden and Bathroom; with `everyone`, the home's everyone chat too, as the welcome chat makes it. Ben
 * wrote the latest message in each pinned room. Runs `body`, then deletes the home.
 */
async function withPins(page: Page, pins: string[], body: (home: Home, rooms: Record<string, Room>) => Promise<void>, { everyone = false } = {}) {
  const knex: Knex = connectTestDb();
  let home: Home | null = null;
  cleanup.after(async () => {
    await home?.remove();
    await knex.destroy();
  });
  home = await homeWithBen(page, knex);
  await body(home, await pinnedRooms(page, knex, home, pins, { everyone }));
}

/** The rooms withPins makes in `home`, by title: Garden, Bathroom, then `pins` pinned in that order. */
async function pinnedRooms(page: Page, knex: Knex, home: Home, pins: string[], { everyone = false } = {}) {
  const rooms: Record<string, Room> = {};
  const room = async (title: string, extra: Record<string, unknown> = {}) => {
    const { id } = await seedChat(knex, { homeId: home.homeId, title, people: [home.owner, home.ben], bots: [home.chef], ...extra });
    rooms[title] = { id, title };
    return id;
  };
  if (everyone) await room(home.name, { everyone: true });
  for (const title of ["Garden", "Bathroom"]) await room(title);
  const api = await homeApi(page, home.path);
  for (const title of pins) {
    const id = await room(title);
    await seedMessage(knex, { homeId: home.homeId, chatId: id, userId: home.ben, body: { text: `${title}: tiles arrive Monday` } });
    await api.patch(`/chats/${id}/place`, { pinned: true });
  }
  return rooms;
}

test("pinned rooms sit in Rooms above the other rooms, in pin order, each a Rooms row's size with its whole name and pin mark", async ({ page }) => {
  // Names that fit a Rooms row beside its pin mark and globe; a longer one is cut at the row's end (D-189), as any room's.
  await withPins(page, ["Kitchen", "Builders' quotes", "Boiler"], async (home) => {
    await openShell(page, "", home.path);
    await expect.poll(() => pinnedNames(page)).toEqual(["Kitchen", "Builders' quotes", "Boiler"]);
    const row = await box(roomRow(page, "Garden"));
    const pins = await Promise.all(["Kitchen", "Builders' quotes", "Boiler"].map((title) => box(pinnedRow(page, title))));
    for (const pin of pins) {
      expect(pin.height, "a row's height").toBe(row.height);
      expect(Math.abs(pin.width - row.width), "a row's width").toBeLessThanOrEqual(1);
      expect(pin.x).toBe(row.x);
    }
    expect([pins[1].y, pins[2].y], "one under another").toEqual([pins[0].y + pins[0].height + 2, pins[1].y + pins[1].height + 2]);
    expect(pins[2].y, "above the other rooms").toBeLessThan(row.y);
    await expect(topBlock(page), "no Pinned chats block at the top").toHaveCount(0);
    for (const title of ["Kitchen", "Builders' quotes", "Boiler"]) {
      // The name's own part, by its class, for its width: the layout check measures the row's own parts, which have no role.
      const name = pinnedRow(page, title).locator(".mb-row__name");
      expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth), `${title} isn't cut short`).toBe(true);
      await expect(pinMark(pinnedRow(page, title))).toBeVisible();
    }
  });
});

test("the everyone chat is the first row under Rooms with a pin mark, and a room pinned comes right under it", async ({ page }) => {
  await withPins(page, [], async (home) => {
    await openShell(page, "", home.path);
    const everyone = roomRow(page, home.name);
    await expect(roomsRows(page).first()).toHaveAccessibleName(home.name);
    await expect(everyone, "what opens with no chat named").toHaveAttribute("aria-current", "page");
    await expect(pinMark(everyone)).toBeVisible();
    await expect(pinMark(roomRow(page, "Garden"))).toHaveCount(0);
    await expect(everyone).toHaveAttribute("draggable", "false");
    expect((await box(everyone)).height).toBe((await box(roomRow(page, "Garden"))).height);
    await expect(topBlock(page)).toHaveCount(0);
    await expect.poll(() => pinnedNames(page), "the everyone chat alone").toEqual([home.name]);

    // Its menu has no Pin, Unpin, Move to, Leave, Archive or Delete.
    await everyone.click({ button: "right" });
    await expect(shell.menuItems(page)).toHaveText(["Mark as unread", "Mute", "Rename room", "Copy room ID", "Hide from sidebar"]);
    await page.keyboard.press("Escape");

    // Another room pinned is the only pinned room, right under the everyone chat, which stays Rooms' first row.
    await roomsRows(page).filter({ hasText: "Garden" }).click({ button: "right" });
    await shell.menuItems(page).filter({ hasText: /^Pin$/u }).click();
    await expect.poll(() => pinnedNames(page)).toEqual([home.name, "Garden"]);
    await expect(roomsRows(page).first()).toHaveAccessibleName(home.name);
    await expect(roomsRows(page).nth(1)).toHaveAccessibleName("Garden");
    await expect(topBlock(page)).toHaveCount(0);
  }, { everyone: true });
});

test("a pinned row has a pinned chat's menu, and dragging it reorders the pins, showing the new order as it goes", async ({ page }) => {
  await withPins(page, ["Kitchen", "Party"], async (home, rooms) => {
    await openShell(page, `?chat=${rooms.Garden.id}`, home.path);
    await pinnedRow(page, "Kitchen").click({ button: "right" });
    await expect(shell.menuItems(page)).toHaveText(["Unpin", "Mark as unread", "Mute", "Rename room", "Copy room ID", "Hide from sidebar", "Leave room", "Archive", "Delete"]);
    await page.keyboard.press("Escape");
    await expect(shell.menuItems(page)).toHaveCount(0);

    // Dragged over Party, Kitchen takes its place at once, and the block shows it's where the drop goes.
    await pinnedRow(page, "Kitchen").hover();
    await page.mouse.down();
    const party = await box(pinnedRow(page, "Party"));
    await page.mouse.move(party.x + party.width / 2, party.y + party.height / 2, { steps: 8 });
    await expect.poll(() => pinnedNames(page)).toEqual(["Party", "Kitchen"]);
    // Marked as where the drop goes: a look only, by its class.
    await expect(pinnedBlock(page)).toHaveClass(/\bmb-drop-zone\b/u);
    const saved = answered(page, "PUT", `/api${home.path}/chat-pins`);
    await page.mouse.up();
    const answer = await saved;
    expect(answer.ok()).toBe(true);
    expect(answer.request().postDataJSON()).toEqual({ chatIds: [rooms.Party.id, rooms.Kitchen.id] });
    await expect(pinnedBlock(page)).not.toHaveClass(/\bmb-drop-zone\b/u);
    await expect.poll(() => pinnedNames(page)).toEqual(["Party", "Kitchen"]);

    await openShell(page, "", home.path);
    await expect.poll(() => pinnedNames(page), "kept").toEqual(["Party", "Kitchen"]);
  });
});

test("a room's Move to shows the sections beside its menu, which stays open, and a section picked closes both and files the room", async ({ page }) => {
  await withPins(page, [], async (home, rooms) => {
    const api = await homeApi(page, home.path);
    const { sections } = await api.post("/chat-sections", { name: "Renovation" });
    const renovation = sections.find((section: { name: string }) => section.name === "Renovation");
    await openShell(page, `?chat=${rooms.Bathroom.id}`, home.path);
    await roomRow(page, "Garden").click({ button: "right" });
    const item = (name: string) => shell.menuItems(page).filter({ hasText: new RegExp(`^${name}$`, "u") });
    // A section is one of a choice: a menuitemradio, the one the room is in checked (MercbotContextMenu.vue).
    const choice = (name: string) => page.getByRole("menuitemradio", { name, exact: true });

    // A click on Move to, as on any row that only leads on, leaves the menu open, with the sections beside it.
    await item("Move to").click();
    await expect(choice("Renovation")).toBeVisible();
    await expect(choice("Unassigned")).toBeVisible();
    await expect(item("Move to"), "the room's menu is still open").toBeVisible();
    await expect(item("Pin")).toBeVisible();

    const moved = answered(page, "PATCH", `/api${home.path}/chats/${rooms.Garden.id}/place`);
    await choice("Renovation").click();
    await expect(page.getByRole("menu"), "both menus closed").toHaveCount(0);
    const answer = await moved;
    expect(answer.ok()).toBe(true);
    expect(answer.request().postDataJSON()).toEqual({ sectionId: renovation.id });
    // Its section's header, which folds it, is in Rooms now.
    await expect(shell.section(page, "Rooms").getByRole("button", { name: "Renovation", exact: true })).toBeVisible();

    await roomRow(page, "Garden").click({ button: "right" });
    await item("Move to").hover();
    // The section it's in is the checked one, as a screen reader hears it (MercbotContextMenu.vue: a menuitemradio,
    // aria-checked), and the only one ticked.
    await expect(page.getByRole("menuitemradio", { checked: true })).toHaveText(["Renovation"]);
    await expect(choice("Renovation").locator(".v-icon"), "the room's section is checked").toHaveCSS("opacity", "1");
    await expect(choice("Unassigned").locator(".v-icon")).toHaveCSS("opacity", "0");
    await page.keyboard.press("Escape");
  });
});

test("Rename room on a pinned row names it in place, a row's height: Enter keeps the new name, Escape the old one", async ({ page }) => {
  await withPins(page, ["Kitchen", "Party"], async (home, rooms) => {
    await openShell(page, `?chat=${rooms.Garden.id}`, home.path);
    const row = await box(roomRow(page, "Bathroom"));
    const rename = async (title: string) => {
      await pinnedRow(page, title).click({ button: "right" });
      await shell.menuItems(page).filter({ hasText: /^Rename room$/u }).click();
      const field = pinnedRow(page, title).getByRole("textbox", { name: "Chat name" });
      await expect(field).toBeFocused();
      await expect(field).toHaveValue(title);
      expect(await field.evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd]), "its name selected").toEqual([0, title.length]);
      const pinned = await box(pinnedRow(page, title));
      expect(pinned.height, "the row stays a row's height").toBeLessThanOrEqual(row.height);
      const input = await box(field);
      expect(input.x + input.width, "the field within its row").toBeLessThanOrEqual(pinned.x + pinned.width);
      return field;
    };

    // Enter keeps the new name, on the row and for the chat.
    const kitchen = await rename("Kitchen");
    const saved = answered(page, "PATCH", `/api${home.path}/chats/${rooms.Kitchen.id}`);
    await kitchen.fill("Kitchen and dining");
    await kitchen.press("Enter");
    const answer = await saved;
    expect([answer.ok(), answer.request().postDataJSON()]).toEqual([true, { title: "Kitchen and dining" }]);
    await expect(kitchen).toHaveCount(0);
    await expect.poll(() => pinnedNames(page)).toEqual(["Kitchen and dining", "Party"]);

    // Escape leaves it as it was, asking nothing of the server.
    const asked: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "PATCH") asked.push(new URL(request.url()).pathname);
    });
    const party = await rename("Party");
    await party.fill("Nothing");
    await party.press("Escape");
    await expect(party).toHaveCount(0);
    await expect.poll(() => pinnedNames(page)).toEqual(["Kitchen and dining", "Party"]);
    expect(asked).toEqual([]);
  });
});

// These three only read a home with Kitchen and Party pinned (a chat opened, the keyboard's focus, the phone's drawer),
// so they share one, made once (a home of their own took 2 s of each, test pass 2026-12-12); each starts on Garden.
test.describe(() => {
  let knex: Knex;
  let shared: { home: Home; rooms: Record<string, Room> };
  test.beforeAll(async ({ browser }) => {
    knex = connectTestDb();
    const page = await browser.newPage();
    try {
      const home = await homeWithBen(page, knex);
      shared = { home, rooms: await pinnedRooms(page, knex, home, ["Kitchen", "Party"]) };
    } finally {
      await page.close();
    }
  });
  test.afterAll(async () => {
    await shared?.home.remove();
    await knex?.destroy();
  });

  test("a pinned row opens its chat and shows it selected", async ({ page }) => {
    const { home, rooms } = shared;
    await openShell(page, `?chat=${rooms.Garden.id}`, home.path);
    const kitchen = pinnedRow(page, "Kitchen");
    await expect(kitchen).not.toHaveAttribute("aria-current", "page");
    await expect(kitchen, "its latest message in its description, as a row's").toHaveAttribute("title", /Kitchen: tiles arrive Monday/u);
    await kitchen.click();
    await expect(page).toHaveURL(shell.chatInAddress(rooms.Kitchen.id));
    await expect(kitchen).toHaveAttribute("aria-current", "page");
    await expect(kitchen).toHaveClass(/\bmb-row--selected\b/u);
    await expect(pinnedRow(page, "Party")).not.toHaveAttribute("aria-current", "page");
  });

  test("a pinned row takes the keyboard's focus with a ring, and Enter opens its chat", async ({ page }) => {
    const { home, rooms } = shared;
    await openShell(page, `?chat=${rooms.Garden.id}`, home.path);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      // The first room after the pinned ones, then back one.
      await roomsRows(page).nth(2).focus();
      await page.keyboard.press("Shift+Tab");
      const party = pinnedRow(page, "Party");
      await expect(party).toBeFocused();
      const ring = await focusRing(party);
      expect(ring.style, colorScheme).toBe("solid");
      expect(ring.width, colorScheme).toBeGreaterThanOrEqual(2);
      expect(ring.ratio, `${colorScheme}: the ring against what's behind it`).toBeGreaterThanOrEqual(3);
    }
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(shell.chatInAddress(rooms.Party.id));
    await expect(pinnedRow(page, "Party")).toHaveAttribute("aria-current", "page");
  });

  test("on a phone the pinned chats are in the drawer, within its width, and a pinned row opens its chat and closes the drawer", async ({ page }) => {
    const { home, rooms } = shared;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    await openShell(page, `?chat=${rooms.Garden.id}`, home.path);
    await shell.chat(page).getByRole("button", { name: "Your chats" }).click();
    await expect.poll(() => pinnedNames(page)).toEqual(["Kitchen", "Party"]);
    const sidebar = await box(shell.sidebar(page));
    for (const title of ["Kitchen", "Party"]) {
      const pinned = await box(pinnedRow(page, title));
      expect(pinned.x + pinned.width, `${title} within the drawer`).toBeLessThanOrEqual(sidebar.x + sidebar.width);
      expect(pinned.height).toBe((await box(roomRow(page, "Garden"))).height);
    }
    await pinnedRow(page, "Party").click();
    await expect(page).toHaveURL(shell.chatInAddress(rooms.Party.id));
    await expect(shell.sidebar(page)).toBeHidden();
  });
});

/**
 * The page light and dark, then at a phone's width with the drawer open, light and dark, as `<name>-<scheme>-<size>.png`.
 * A run that keeps no pictures switches no scheme and opens no drawer (test pass, 2026-12-12), and leaves the page as one
 * that does: light, reduced motion.
 */
async function shots(page: Page, testInfo: TestInfo, name: string) {
  if (!keepsShots()) {
    await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
    return;
  }
  const size = page.viewportSize();
  for (const phone of [false, true]) {
    if (phone) {
      await page.setViewportSize({ width: 390, height: 844 });
      await shell.chat(page).getByRole("button", { name: "Your chats" }).click();
      await expect(shell.sidebar(page)).toBeVisible();
    }
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: "reduce" });
      await expect(page.locator(".v-application")).toHaveClass(new RegExp(`\\bv-theme--(workspace-)?${scheme}\\b`, "u"));
      // The pointer off the sidebar, so nothing in it shows hovered.
      const { width = 1280, height = 720 } = page.viewportSize() ?? {};
      await page.mouse.move(width - 2, height / 2);
      await keepShot(page, testInfo.outputPath(`${name}-${scheme}-${phone ? "phone" : "desktop"}.png`), { animations: "disabled" });
    }
  }
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  if (size) await page.setViewportSize(size);
}

for (const count of [1, 2, 4]) {
  test(`${count} pinned ${count === 1 ? "chat" : "chats"} beside the everyone chat, light and dark, desktop and phone`, async ({ page }, testInfo) => {
    const pins = ["Kitchen", "Saturday party", "Quotes from the builders", "Boiler"].slice(0, count);
    await withPins(page, pins, async (home, rooms) => {
      await openShell(page, `?chat=${rooms.Kitchen.id}`, home.path);
      await expect(pinnedRow(page, pins.at(-1)!)).toBeVisible();
      await shots(page, testInfo, `pinned-${count}`);
      await expect.poll(() => pinnedNames(page)).toEqual([home.name, ...pins]);
      await expect(roomsRows(page).first()).toHaveAccessibleName(home.name);
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        for (const title of pins) expect(await textContrast(pinnedRow(page, title)), `${colorScheme}: ${title}'s name`).toBeGreaterThanOrEqual(4.5);
      }
    }, { everyone: true });
  });
}
