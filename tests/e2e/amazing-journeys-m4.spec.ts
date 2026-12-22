import type { Knex } from "knex";
import type { BrowserContext, Locator } from "@playwright/test";
import { seenInScene, tapCounter } from "./amazing";
import { type Excuse, expectAxeContrast } from "./axe";
import { connectTestDb, expect, homeApi, homeWithBen, makeChat, test, type Page } from "./harness";
import { expectReadable } from "./readable";

// Amazing mode's Milestone 4 walked in a real browser (plan item 32; amazing-journeys.md J11, J13's room actions and J10's
// "+"): a room's file found through its filing cabinet; a room managed by touch (the lamp mutes it, the name sign's card
// pins and renames it, a bot standing there opens its card, the clock shows its recurring tasks); and someone invited
// from the "+" at the end of who's there. Each journey runs once, on a phone (360 by 640), where J13 counts its taps,
// counting the taps it takes: a tap is a click at the middle of what the person sees, as a finger lands, so whatever is
// drawn on top there takes it. The checks that depend on the screen then run again on the same page at the plan's four
// sizes (the journeys' things in reach, on top and at least 44 px; the rest in reach or in Mercbot's menu, all of them in
// a phone on its side, which shows the room as its band; a peek wholly on the screen), once from the keyboard alone (Tab to a thing, Enter to peek, Enter to act, Esc back to it) and once with
// reduced motion (labels in place of a first visit's glints, a still picture, the files' stage faded in, not grown);
// and the picture, a peek and the Room card are read by axe's contrast check in light and dark.
//
// Tap counts are amazing-journeys.md's, written before the owner's 21 Dec decision that a drawn thing's first tap shows
// its peek and the second acts (plan item 28): a thing J13 counts as one tap (the cabinet, the lamp, the "+", the name
// sign) takes that one more here (PEEK); J13's clock ("See them") and figure ("Card") counts have their peek already.
//
// One home of the file's own (harness.ts homeWithBen: Ben Rossi a member, the owner's bot Chef, Mercbot its main bot), a
// room "Launch party" with Chef in it (its leader) and a file in its folder's Suppliers, made once for the file and
// removed after it. The device is in amazing mode (shellPreferences.js, this device's localStorage) and past its first
// visits (no glints, no "tap me", no While you were away), but for the reduced motion check's, which is a first visit.
// Run with: vibe64-helper playwright suite mercbot-e2e tests/e2e/amazing-journeys-m4.spec.ts

/** The one tap a drawn thing's first use costs over J13's count: its peek (plan item 28). */
const PEEK = 1;
/** J13's taps (amazing-journeys.md), each from the room the person is in. */
const J13 = { files: 1, invite: 1, mute: 1, pin: 2, rename: 2, tasks: 2, botCard: 2 };
/** J11's browsing: the filing cabinet, the Suppliers folder, the file. */
const J11_BROWSE = 3;
/** How long a peek shown lets the next tap on its thing act at once (tappables.js PEEK_RECENT_MS), and a moment more. */
const PEEK_FORGOTTEN_MS = 11_000;
const PHONE = { width: 360, height: 640 };
const COMPUTER = { width: 1280, height: 800 };
/** The plan's four sizes: a small phone, a larger one, a phone on its side and a computer. */
const SIZES = [PHONE, { width: 390, height: 844 }, { width: 640, height: 360 }, COMPUTER] as const;
/** The least a tap target takes each way (plan's ground rules). */
const TARGET_PX = 44;
const ROOM = "Launch party";
const RENAMED = "Launch party, Friday";
const FOLDER = "Suppliers";
const FILE = "flour-prices.txt";
const FILE_TEXT = "Flour, 25 kg: 18.40";

/** This device in amazing mode (shellPreferences.js), past its first room and Mercbot's "tap me" unless `firstVisit`. */
async function amazingDevice(target: Page | BrowserContext, { firstVisit = false } = {}) {
  await target.addInitScript(({ firstVisit: first }) => {
    const key = "mercbot.shell";
    const kept = JSON.parse(window.localStorage.getItem(key) || "{}");
    const seen = first ? { firstLookSeen: false, roomEntries: 0 } : { firstLookSeen: true, roomEntries: 20 };
    window.localStorage.setItem(key, JSON.stringify({ ...kept, mode: "amazing", mercbotTapHints: 3, lastSeen: Date.now(), ...seen }));
    // Notifications aren't asked about here (notifyNudge.js): a blocked browser's bar would take a phone's chat.
    window.localStorage.setItem("mercbot.notify.noReminders", "1");
    // Each Element.animate's properties, so a test reads how a move went however short it was (morph.js animates so).
    const animated: string[][] = [];
    Object.assign(window, { animatedProperties: animated });
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (keyframes, options) {
      const frames = Array.isArray(keyframes) ? keyframes : keyframes ? [keyframes] : [];
      const moved = [...new Set(frames.flatMap((frame) => Object.keys(frame || {}).filter((name) => !["offset", "easing", "composite"].includes(name))))];
      animated.push(moved.map((name) => `${name} ${String((this as Element).getAttribute("class") || (this as Element).tagName).split(" ")[0]}`));
      return animate.call(this, keyframes, options);
    };
  }, { firstVisit });
}

/** How many moves Element.animate started, and those since `from`, each "<property> <its element's first class>". */
const animatedCount = (page: Page) => page.evaluate(() => (window as unknown as { animatedProperties: string[][] }).animatedProperties.length);
const animatedSince = (page: Page, from: number) =>
  page.evaluate((at) => [...new Set((window as unknown as { animatedProperties: string[][] }).animatedProperties.slice(at).flat())].sort(), from);

/** A drawn thing in the room's picture, by its button's name. */
const thing = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const things = {
  cabinet: (page: Page) => thing(page, "Filing cabinet: this room's files"),
  clock: (page: Page) => thing(page, "Clock: this room's recurring tasks"),
  lamp: (page: Page) => thing(page, /^Lamp: /u),
  board: (page: Page) => thing(page, "Notice board: what's pinned here"),
  door: (page: Page) => thing(page, "Door: back to Mercbot"),
  plus: (page: Page) => thing(page, "Invite someone"),
  sign: (page: Page, title: string) => thing(page, `${title}: the room's card`),
  mercbot: (page: Page) => thing(page, /^Mercbot: /u)
};
/** Who stands in the room's picture, each a button. */
const cast = (page: Page) => page.getByRole("list", { name: "Who's in this room" });
const figure = (page: Page, name: string) => cast(page).getByRole("button", { name, exact: true });
/** A thing's peek, by its title. */
const peek = (page: Page, title: string) => page.getByRole("dialog", { name: title, exact: true });
/** A card in the chat (MercbotDialogFrame.vue as a card), or the dialog it is where cards have no place, by its title. */
const card = (page: Page, title: string) => page.getByRole("region", { name: title, exact: true }).or(page.getByRole("dialog", { name: title, exact: true }));
const filesStage = (page: Page) => page.getByRole("region", { name: "Files", exact: true });

/** Whether the person sees enough of a thing to tap it: at least TARGET_PX each way. */
const inSight = (at: Awaited<ReturnType<typeof seenInScene>>) => at.width >= TARGET_PX && at.height >= TARGET_PX;

/**
 * Drags the room's picture sideways (P4) until `target` stands at its middle: pressed on an empty part of it (no button
 * there) and moved, then settled. Not a tap: J14 counts panning apart. On a phone the world's ends are out of sight.
 */
async function dragIntoSight(page: Page, target: Locator) {
  const { empty, by } = await page.locator(".mb-scene").first().evaluate((scene, button) => {
    const box = scene.getBoundingClientRect();
    const thingBox = (button as Element).getBoundingClientRect();
    const shift = box.left + box.width / 2 - (thingBox.left + thingBox.width / 2);
    for (let y = box.top + 12; y < box.bottom - 12; y += 8) {
      for (let x = box.left + box.width / 2; x < box.right - 12; x += 8) {
        const at = document.elementFromPoint(x, y);
        if (at && scene.contains(at) && !at.closest("button, [role='button'], li")) return { empty: { x, y }, by: shift };
      }
    }
    return { empty: null, by: shift };
  }, await target.elementHandle());
  expect(empty, "an empty part of the picture to press on").not.toBeNull();
  await page.mouse.move(empty!.x, empty!.y);
  await page.mouse.down();
  for (let step = 1; step <= 8; step += 1) await page.mouse.move(empty!.x + (by * step) / 8, empty!.y);
  await page.mouse.up();
  await expect.poll(async () => inSight(await seenInScene(target)), { message: "in sight once dragged to" }).toBe(true);
  await roomSettled(page);
}

type Shared = { knex: Knex; home: Awaited<ReturnType<typeof homeWithBen>>; roomId: string; title: string; page: Page };
let shared: Shared;

/** The room as the server has it. */
const roomNow = async (page: Page) => (await (await homeApi(page, shared.home.path)).get(`/chats/${shared.roomId}`)).chat;

/**
 * The room's picture once it has settled: its way in (two doors sliding open over it, then who's there stepping in, one
 * after another) and any move of its things played out, so a tap lands on the thing, not on a door still sliding. Its
 * ambient loops (rain, steam) never end and are no move of this kind.
 */
async function roomSettled(page: Page) {
  await expect.poll(() => page.locator(".mb-scene").first().evaluate((scene) => document.getAnimations().filter((animation) => {
    const effect = animation.effect as KeyframeEffect | null;
    return animation.playState === "running" && effect?.getComputedTiming().endTime !== Infinity && scene.contains(effect?.target as Node | null);
  }).length), { message: "the room's picture settles" }).toBe(0);
}

/** The room's shell on `page`, once its picture shows and has settled. */
async function openRoom(page: Page, title: string) {
  await page.goto(`${shared.home.path}?chat=${shared.roomId}`);
  await expect(things.sign(page, title)).toBeVisible();
  await roomSettled(page);
}

test.beforeAll(async ({ browser }) => {
  const knex = connectTestDb();
  const page = await browser.newPage({ viewport: PHONE });
  const home = await homeWithBen(page, knex, { people: 1, bots: 1 });
  const room = await makeChat(page, { title: ROOM, bots: [home.chef] }, home.path);
  const api = await homeApi(page, home.path);
  // The room's own folder, where its filing cabinet opens (FileBrowser.vue's start: "This room", through its first bot).
  const at = `chat=${room.id}&bot=${home.chef}`;
  await api.post(`/files/folder?${at}`, { path: `/files/chat/${FOLDER}` });
  const upload = await page.request.post(`/api${home.path}/files/upload?folder=${encodeURIComponent(`/files/chat/${FOLDER}`)}&${at}`, {
    headers: api.headers, multipart: { file: { name: FILE, mimeType: "text/plain", buffer: Buffer.from(`${FILE_TEXT}\n`) } }
  });
  expect(upload.ok(), await upload.text()).toBe(true);
  // The page's clock is the test's to move past a peek's 10 seconds; it runs as usual otherwise.
  await page.clock.install();
  await amazingDevice(page);
  shared = { knex, home, roomId: String(room.id), title: ROOM, page };
  await openRoom(page, ROOM);
});

test.afterAll(async () => {
  if (!shared) return;
  await shared.page.close().catch(() => null);
  await shared.home.remove();
  await shared.knex.destroy();
});

test("finding a room's file: the filing cabinet opens the room's files on the stage, then its folder, then the file (J11)", async () => {
  const { page } = shared;
  const taps = tapCounter();
  await taps.touch(things.cabinet(page));
  await expect(peek(page, "Files")).toContainText("This room's files.");
  const before = await animatedCount(page);
  await taps.tap(peek(page, "Files").getByRole("button", { name: "Open files", exact: true }));
  const stage = filesStage(page);
  await expect(stage).toBeVisible();
  expect(taps.taps, "the room's files").toBe(J13.files + PEEK);
  // It grows from the cabinet (morph.js: a transform), where reduced motion fades it in (the last test).
  expect(await animatedSince(page, before), "what the stage's moves change").toContain("transform mb-stage");
  const here = stage.getByRole("navigation", { name: /folders$/u }).locator("[aria-current='location']");
  await expect(here).toHaveText("This room");
  await taps.tap(stage.getByRole("button", { name: FOLDER, exact: true }));
  await expect(here).toHaveText(FOLDER);
  await taps.tap(stage.getByRole("button", { name: new RegExp(`^${FILE.replace(/[.]/gu, "\\.")}`, "u") }));
  const viewer = page.getByRole("dialog", { name: FILE });
  await expect(viewer).toContainText(FILE_TEXT);
  expect(taps.taps, "the file, from the room").toBe(J11_BROWSE + PEEK);
  // Back (Esc) closes the viewer, then puts the stage away (plan item 9).
  await page.keyboard.press("Escape");
  await expect(viewer).toHaveCount(0);
  await expect(stage).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
});

test("managing a room by touch: the lamp mutes it, its sign's card pins and renames it, a bot's figure opens its card, the clock its tasks (J13)", async () => {
  const { page } = shared;

  // The lamp stands at the world's right end, out of a phone's sight: the picture is dragged to it first.
  const mute = tapCounter();
  await dragIntoSight(page, things.lamp(page));
  await mute.touch(things.lamp(page));
  await mute.tap(peek(page, "Lamp").getByRole("button", { name: "Mute", exact: true }));
  await expect(things.lamp(page)).toHaveAccessibleName("Lamp: this room is muted");
  await expect.poll(async () => (await roomNow(page)).place.muted).toBe(true);
  expect(mute.taps, "mute this room").toBe(J13.mute + PEEK);

  const pin = tapCounter();
  await pin.touch(things.sign(page, ROOM));
  await pin.tap(peek(page, ROOM).getByRole("button", { name: "Open its card", exact: true }));
  const roomCard = card(page, ROOM);
  await expect(roomCard).toBeVisible();
  await pin.tap(roomCard.getByRole("switch", { name: "Pin" }).or(roomCard.getByRole("checkbox", { name: "Pin" })));
  await expect.poll(async () => (await roomNow(page)).place.pinPosition).not.toBeNull();
  expect(pin.taps, "pin this room").toBe(J13.pin + PEEK);

  // Renamed from the room, walked again from its sign: J13 counts the sign and the name in place, so the sign, its peek's
  // Open its card and Rename room (the typing and its Enter aside). The sign's peek is forgotten first, so its first tap
  // peeks again rather than acting at once.
  await page.keyboard.press("Escape");
  await expect(roomCard).toHaveCount(0);
  await page.clock.fastForward(PEEK_FORGOTTEN_MS);
  const rename = tapCounter();
  await rename.touch(things.sign(page, ROOM));
  await rename.tap(peek(page, ROOM).getByRole("button", { name: "Open its card", exact: true }));
  await rename.tap(roomCard.getByRole("button", { name: "Rename room", exact: true }));
  const newName = roomCard.getByRole("textbox", { name: "Room name" });
  await newName.fill(RENAMED);
  await newName.press("Enter");
  await expect.poll(async () => (await roomNow(page)).title).toBe(RENAMED);
  shared.title = RENAMED;
  await expect(things.sign(page, RENAMED)).toBeVisible();
  expect(rename.taps, "rename this room, from the room (typing and Enter aside)").toBe(J13.rename + PEEK);
  await page.keyboard.press("Escape");
  await expect(card(page, RENAMED)).toHaveCount(0);

  const botCard = tapCounter();
  await botCard.touch(figure(page, "Chef, the leader"));
  await botCard.tap(peek(page, "Chef").getByRole("button", { name: "Card", exact: true }));
  // The bot's card holds the member card, named for the bot too: the outer one is the card.
  const chef = card(page, "Chef's card").first();
  await expect(chef).toBeVisible();
  expect(botCard.taps, "a bot's card").toBe(J13.botCard);
  await page.keyboard.press("Escape");
  await expect(chef).toHaveCount(0);

  // The clock hangs in a phone's sight, clear of the header's ☰ (tappables.js).
  const tasks = tapCounter();
  await tasks.touch(things.clock(page));
  await tasks.tap(peek(page, "Recurring tasks").getByRole("button", { name: "See them", exact: true }));
  const tasksCard = card(page, RENAMED);
  await expect(tasksCard.getByRole("tab", { name: "Tasks" })).toHaveAttribute("aria-selected", "true");
  await expect(tasksCard.getByRole("region", { name: "Tasks" })).toBeVisible();
  expect(tasks.taps, "the room's recurring tasks").toBe(J13.tasks);
  await page.keyboard.press("Escape");
  await expect(tasksCard).toHaveCount(0);
});

test("inviting from the \"+\": its peek's Invite opens the Invite card, and the person picked stands in the room (J10, J13)", async () => {
  const { page, home } = shared;
  const taps = tapCounter();
  await taps.touch(things.plus(page));
  await taps.tap(peek(page, "Invite someone").getByRole("button", { name: "Invite", exact: true }));
  const invite = card(page, "Invite");
  await expect(invite).toBeVisible();
  expect(taps.taps, "the Invite card, from the room").toBe(J13.invite + PEEK);
  await taps.tap(invite.getByRole("combobox", { name: "People and bots" }));
  // An option is named by its initials, the name and what they are: "BR Ben Rossi Person".
  // Its list is drawn over the page (owned by the field, not inside the card).
  await taps.tap(page.getByRole("option", { name: "BR Ben Rossi Person", exact: true }));
  await taps.tap(invite.getByRole("button", { name: "Invite", exact: true }));
  await expect(invite).toHaveCount(0);
  // A figure is named by the person's first name (roomScenes.js sceneCast).
  await expect(figure(page, "Ben")).toBeVisible();
  await expect.poll(async () => (await roomNow(page)).people.map((person: { userId: string }) => String(person.userId)).sort()).toEqual([home.owner, home.ben].sort());
  // The card's own three: its list opened, the person, Invite.
  expect(taps.taps, "someone invited, from the room").toBe(J13.invite + PEEK + 3);
});

/** Each of Mercbot's menu tiles a thing out of sight is reached by instead (amazingMenu.js), by the thing. */
const TILES: Record<string, string | RegExp> = {
  cabinet: "Files", plus: "Invite someone", lamp: /^(Mute|Unmute)$/u, clock: "Recurring tasks", board: "Notice board", door: "Back to Mercbot"
};

for (const size of SIZES) {
  test(`at ${size.width} by ${size.height}: the journeys' things in reach, on top and at least 44 px, the rest too or in the menu, and a peek on the screen`, async () => {
    const { page } = shared;
    await page.setViewportSize(size);
    await roomSettled(page);
    await expect(things.sign(page, shared.title)).toBeVisible();
    // A screen under 560 px tall (a phone on its side) shows the room as its 72 px band (roomScenes.js roomBanded): the
    // name sign, a small Mercbot, the leader and the computer, the picture's things and who's there hidden till it grows.
    const band = (await page.locator(".mb-scene--band").count()) > 0;
    // The journeys' own (the cabinet, the "+", the name sign and everyone standing there) are in sight at every size.
    const wrong: Record<string, unknown> = {};
    const journeys: Record<string, Locator> = band
      ? { sign: things.sign(page, shared.title), mercbot: things.mercbot(page) }
      : { cabinet: things.cabinet(page), plus: things.plus(page), sign: things.sign(page, shared.title) };
    if (!band) {
      for (const name of await cast(page).getByRole("button").evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") || ""))) {
        journeys[name] = cast(page).getByRole("button", { name, exact: true });
      }
    }
    for (const [name, target] of Object.entries(journeys)) {
      const at = await seenInScene(target);
      if (!inSight(at) || !at.onTop) wrong[name] = at;
    }
    // The others: in sight and on top, or out of sight and in Mercbot's menu (plan item 29); in the band, all of them.
    const outOfSight: string[] = band ? ["cabinet", "plus"] : [];
    const others: Record<string, Locator> = { lamp: things.lamp(page), clock: things.clock(page), board: things.board(page), door: things.door(page) };
    for (const [name, target] of Object.entries(others)) {
      const at = band ? null : await seenInScene(target);
      if (!at || !inSight(at)) outOfSight.push(name);
      else if (!at.onTop) wrong[name] = at;
    }
    expect(wrong, "each in sight, on top, at least 44 by 44 px").toEqual({});
    test.info().annotations.push({ type: "out of sight", description: `${size.width}x${size.height}${band ? " (band)" : ""}: ${outOfSight.join(", ") || "none"}` });
    if (outOfSight.length) {
      // Mercbot standing in the room (or in its band) opens his menu at the first tap (his menu is his peek).
      await tapCounter().touch(things.mercbot(page).first());
      const more = page.getByRole("menuitem", { name: "Everything else…", exact: true });
      await more.click();
      for (const name of outOfSight) await expect(page.getByRole("menuitem", { name: TILES[name], exact: typeof TILES[name] === "string" }), `${name}'s tile`).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menuitem")).toHaveCount(0);
    }
    // A peek lies wholly on the screen, wherever its thing stands: the "+"'s, or in the band the name sign's.
    await page.clock.fastForward(PEEK_FORGOTTEN_MS);
    await tapCounter().touch(band ? things.sign(page, shared.title) : things.plus(page));
    const shown = peek(page, band ? shared.title : "Invite someone");
    await expect(shown).toBeVisible();
    const box = await shown.boundingBox();
    expect(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, `the peek ${JSON.stringify(box)} on the screen`).toBe(true);
    await page.keyboard.press("Escape");
    await expect(shown).toHaveCount(0);
    await page.clock.fastForward(PEEK_FORGOTTEN_MS);
  });
}

/**
 * The picture's texts axe can't decide, each excused by its words and reason, and measured by readable.ts instead (its
 * own pill composed on what it's drawn on): who stands there (their name tags and a person's initials), whose stack
 * axe takes the things' layer into (transparent, drawn over them so a thing takes its own spot's tap), and the name
 * sign's pill over the picture's drawing.
 */
async function pictureExcuses(picture: Locator): Promise<Excuse[]> {
  const why = "drawn on its own pill or face over the picture, under the things' transparent layer; readable.ts measures it there";
  const texts = await picture.locator(".mb-scene__tag, .mb-scene__person").evaluateAll((spans) => spans.map((span) => (span.textContent || "").trim()).filter(Boolean));
  return [
    ...texts.flatMap((text) => ["bgOverlap", "imgNode"].map((reason) => ({ text, reason, why }))),
    { text: shared.title, reason: "imgNode", why: "the name sign's pill over the picture's drawing; readable.ts measures it on its pill" }
  ];
}

/** A peek's line, beside its tail (a pseudo-element axe won't see through), measured by readable.ts on the peek. */
const peekExcuse = (line: string): Excuse => ({ text: line, reason: "elmPartiallyObscuring", why: "beside the peek's tail, a pseudo-element; readable.ts measures it on the peek" });

test("the room's picture, a peek and the Room card read well in light and dark (axe's contrast check)", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  await roomSettled(page);
  await page.mouse.move(-1, -1);
  const picture = page.getByRole("banner").getByRole("region").first();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await expect(page.locator(".v-application").first()).toHaveClass(new RegExp(`\\bv-theme--(?:[a-z]+-)*${colorScheme}\\b`, "u"));
    await roomSettled(page);
    await expectAxeContrast(page, `the room's picture, ${colorScheme}`, picture, await pictureExcuses(picture));
    await expectReadable(page, `the room's picture, ${colorScheme}`, picture);
    await page.clock.fastForward(PEEK_FORGOTTEN_MS);
    await tapCounter().touch(things.sign(page, shared.title));
    const signPeek = peek(page, shared.title);
    await expect(signPeek).toBeVisible();
    await expectAxeContrast(page, `the name sign's peek, ${colorScheme}`, signPeek, [peekExcuse("Its name, its people and bots, and how it's set.")]);
    await expectReadable(page, `the name sign's peek, ${colorScheme}`, signPeek);
    await signPeek.getByRole("button", { name: "Open its card", exact: true }).click();
    const roomCard = card(page, shared.title);
    await expect(roomCard).toBeVisible();
    await page.mouse.move(-1, -1);
    await expectAxeContrast(page, `the Room card, ${colorScheme}`, roomCard);
    await page.keyboard.press("Escape");
    await expect(roomCard).toHaveCount(0);
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.clock.fastForward(PEEK_FORGOTTEN_MS);
});

/**
 * Tab, from where the keyboard is, until `target` has it, or a failure past `most` presses. A room's thing is out of reach
 * while the keyboard is in the composer (the room is its band then, item 10), so it is looked for without waiting.
 */
async function tabTo(page: Page, target: Locator, most = 80) {
  for (let presses = 1; presses <= most; presses += 1) {
    await page.keyboard.press("Tab");
    if (await target.evaluateAll((elements) => elements.some((element) => element === document.activeElement))) return;
  }
  throw new Error(`${most} presses of Tab never reached it`);
}

test("from the keyboard alone: Tab reaches the cabinet and the \"+\", Enter peeks, Enter acts, and Esc gives the keyboard back to the thing", async () => {
  const { page } = shared;
  await page.setViewportSize(COMPUTER);
  await page.clock.fastForward(PEEK_FORGOTTEN_MS);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  await tabTo(page, things.cabinet(page));
  await page.keyboard.press("Enter");
  await expect(peek(page, "Files").getByRole("button", { name: "Open files", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(filesStage(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(filesStage(page)).toHaveCount(0);
  await expect(things.cabinet(page)).toBeFocused();

  await tabTo(page, things.plus(page));
  await page.keyboard.press("Enter");
  await expect(peek(page, "Invite someone").getByRole("button", { name: "Invite", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  const invite = card(page, "Invite");
  await expect(invite.getByRole("combobox", { name: "People and bots" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(invite).toHaveCount(0);
  await expect(things.plus(page)).toBeFocused();
});

test("with reduced motion: a first visit labels the things instead of glinting them, the picture keeps still, and the files' stage fades in", async ({ browser }) => {
  const context = await browser.newContext({ viewport: PHONE, reducedMotion: "reduce" });
  try {
    await amazingDevice(context, { firstVisit: true });
    const page = await context.newPage();
    await openRoom(page, shared.title);
    // The first visit's things show their labels (MercbotRoomScene.vue), and none pulses.
    const labels = page.locator(".mb-scene__label");
    await expect(labels.filter({ hasText: /^Files$/u })).toBeVisible();
    await expect(labels.filter({ hasText: /^Recurring tasks$/u })).toBeAttached();
    await expect(page.locator(".mb-tappable--glint")).toHaveCount(0);
    // Nothing in the picture moves on its own.
    const moving = await page.locator(".mb-scene").first().evaluate((scene) => document.getAnimations()
      .filter((animation) => animation.playState === "running" && scene.contains((animation.effect as KeyframeEffect | null)?.target as Node | null))
      .map((animation) => (animation instanceof CSSAnimation ? animation.animationName : animation instanceof CSSTransition ? animation.transitionProperty : "an animation")));
    expect(moving, "the picture's moves").toEqual([]);
    // The files' stage comes in as a fade: its moves change opacity alone (morph.js).
    const before = await animatedCount(page);
    await tapCounter().touch(things.cabinet(page));
    await peek(page, "Files").getByRole("button", { name: "Open files", exact: true }).click();
    await expect(filesStage(page)).toBeVisible();
    const stageMoves = (await animatedSince(page, before)).filter((move) => move.endsWith(" mb-stage"));
    expect(stageMoves, "what the stage's moves change").toEqual(["opacity mb-stage"]);
  } finally {
    await context.close();
  }
});
