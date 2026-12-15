import type { Locator } from "@playwright/test";
import { HOME, botNamed, cleanupAfterEach, connectTestDb, expect, homeWithBen, openShell, seedChat, seedMessages, shell, test, type Page } from "./harness";
import { axeContrastFindings, type Excuse, expectAxeContrast } from "./axe";
import { FINISH_ROUNDS, expectReadable, inEachSchemeAndWidth, settledScreen, stillAnimatingFindings, unreadableTextOnceSettled } from "./readable";

// Every text on Mercbot's screens is readable: each screen, light and dark, at a phone's width and a computer's, has
// every text against what it is drawn on judged twice, by readable.ts (each text node and field value against its
// ancestors' backgrounds, composed) and by axe's colour contrast rule (axe.ts: what the browser draws at the text, a
// text axe can't decide failing it unless the screen excuses it, UNDECIDED, so a layer that hid a text from axe fails
// it). Soft, so one run lists every screen's findings. The screens are the fixture home's (its chats with Vera, Files,
// Apps and their data, each Settings section), account settings, help, the templates and the dialogs a person opens
// from the shell, and a home of the test's own for a room's messages, its details and a member's card. A dialog's
// texts are read in the dialog: what lies under its scrim is the screen it opened over, read on its own.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/screens-contrast.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });
const cleanup = cleanupAfterEach();

// The tests share nothing (the groups only read; the room's test makes its own home), so they spread over the workers:
// run one after another, the file took 3.3 minutes of a 6.6-minute run (test pass, 2026-12-12).
test.describe.configure({ mode: "parallel" });

// The texts each screen has whose contrast axe can't decide, by the screen's name, each with axe's reason and why it's
// fine (axe.ts, Excuse). Any other undecided text fails the screen, and an excuse none of a screen's reads used fails it
// too (the text is gone or decided now: take its excuse away). Filled from one run of every screen with none excused
// (test pass, 2026-12-12): these are all the texts axe left undecided.
const UNDECIDED: Record<string, readonly Excuse[]> = {
  // On a computer, the card's last line runs past the bottom of the card's own scrolling area, 900 px tall here, so axe
  // sees it clipped; what shows of it lies on the card's background, against which readable.ts measures it.
  "Vera's card": [{
    text: "Neither serious nor silly, fine with both.",
    reason: "elmPartiallyObscured",
    why: "clipped at the bottom of the card's scrolling area; readable.ts measures it on the card"
  }],
  // On a phone, the contents' fourth entry runs past the bottom of the page's scrolling area, as the card's line does.
  "A template": [
    { text: "Connected apps", reason: "elmPartiallyObscured", why: "clipped at the bottom of the page's scrolling area; readable.ts measures it on the page" },
    { text: "What it can use", reason: "elmPartiallyObscured", why: "clipped at the bottom of the page's scrolling area; readable.ts measures it on the page" }
  ],
  // The room's picture in its details is its people and bots drawn corner to corner (MercbotChatAvatar.vue, a picture
  // only: aria-hidden, the room's name says who's in it), so Chef's face lies over a corner of Ben's initials.
  "A room and its details": [{
    text: "BR",
    reason: "bgOverlap",
    why: "Ben Rossi's initials in the room's picture, which Chef's face overlaps by design; readable.ts measures them on their own face"
  }]
};

/**
 * Both checks of the screen as it is shown now, or of `scope` in it, in each scheme and at each width (readable.ts,
 * inEachSchemeAndWidth), the screen's undecided texts excused (UNDECIDED).
 */
async function expectEveryTextReadable(page: Page, screen: string, scope?: Locator) {
  const excused = UNDECIDED[screen] ?? [];
  const used = new Set<Excuse>();
  await inEachSchemeAndWidth(page, async (where) => {
    await expectReadable(page, `${screen}, ${where}`, scope);
    for (const excuse of await expectAxeContrast(page, `${screen}, ${where}`, scope, excused)) used.add(excuse);
  });
  expect.soft(excused.filter((excuse) => !used.has(excuse)), `${screen}: excuses of undecided texts no read used`).toEqual([]);
}

/** The fixture home's Settings, open at `section` (?settings=, as a link to a section opens it). */
async function openSettings(page: Page, section: string) {
  await openShell(page, `?settings=${section}`);
  await expect(page.getByRole("dialog", { name: "Settings" })).toBeVisible();
}

/** The open Settings at another of its sections, picked from its list as a person picks it (`title`, settingsSections.js). */
async function settingsSection(page: Page, title: string) {
  const row = page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: title, exact: true });
  await row.click({ timeout: 10_000 });
  await expect(row).toHaveAttribute("aria-current", "page");
  // The section's title, its level-2 heading (a group in it may have a heading of the same words).
  await expect(page.getByRole("dialog", { name: "Settings" }).getByRole("heading", { level: 2, name: title, exact: true })).toBeVisible();
}

/**
 * The account settings page open at another of its sections, `path`, by its link in the page's list beside it (a
 * computer's width).
 */
async function accountSection(page: Page, section: string, path: string) {
  // Each section is a link named by its title in the page's list (Profile and Preferences say what they hold under it).
  await page.getByRole("main").getByRole("link", { name: section, exact: true }).click({ timeout: 10_000 });
  await expect(page).toHaveURL(new RegExp(`/account/${path}(?:[?#].*)?$`, "u"));
}

/**
 * A screen, opened, and the part of it whose texts are read (a dialog), else the whole screen; `leave` puts away what
 * it opened over the next screen of its group.
 */
type Screen = { name: string; open: (page: Page) => Promise<void>; scope?: (page: Page) => Locator; leave?: (page: Page) => Promise<void> };
const dialogNamed = (name: string) => (page: Page) => page.getByRole("dialog", { name });

/** A dialog of the shell, opened by `open`, read, then closed with Escape so the next one opens over the same shell. */
const shellDialog = (name: string, open: (page: Page) => Promise<void>): Screen => ({
  name,
  open: async (page) => {
    await open(page);
    await expect(page.getByRole("dialog", { name })).toBeVisible();
  },
  scope: dialogNamed(name),
  leave: async (page) => {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name })).toBeHidden();
  }
});

type Group = { name: string; screens: Screen[] };

/** A group of one screen: the page at `address`, read once `shown` on it is visible. */
const onePage = (name: string, address: string, shown: (page: Page) => Locator): Group => ({
  name,
  screens: [{
    name,
    open: async (page) => {
      await page.goto(address);
      await expect(shown(page)).toBeVisible();
    }
  }]
});

// Settings' sections in pairs (Permissions alone), the last three short ones together, each opened at its first section by its link and the
// rest picked from the list.
const SETTINGS_GROUPS = [
  [["general", "General"], ["computer", "Computer"]],
  [["permissions", "Permissions"]],
  [["files", "Files"], ["templates", "Templates"]],
  [["main-bot", "Main bot and Builder"], ["common-knowledge", "Bots' common knowledge"]],
  [["recurring-tasks", "Recurring tasks"], ["vault", "Vault"]],
  [["usage", "Spending"], ["link", "Mercbot account"], ["about", "About"]]
] as const;
/** A group of Settings' `sections`: the first opened by its link, each next picked from the list, read in the dialog. */
const settingsGroup = (name: string, sections: ReadonlyArray<readonly [string, string]>): Group => ({
  name,
  screens: sections.map(([section, title], at): Screen => ({
    name: `Settings: ${section}`,
    open: (page) => (at === 0 ? openSettings(page, section) : settingsSection(page, title)),
    scope: dialogNamed("Settings")
  }))
});
const APPS_TABS = [
  [["", "My BotApps"], ["activity", "Activity"]],
  [["templates", "Get BotApps"]],
  [["scripts", "Scripts"], ["look", "Look"]]
] as const;
/** A group of BotApp Center's `tabs`: the first opened by its address, each next picked as a person picks it. */
const appsTabsGroup = (name: string, tabs: ReadonlyArray<readonly [string, string]>): Group => ({
  name,
  screens: tabs.map(([tab, title], at): Screen => ({
    name: `Apps${tab ? ` (${tab})` : ""}`,
    open: async (page) => {
      if (at === 0) await page.goto(`${HOME}/apps${tab ? `?tab=${tab}` : ""}`);
      else await page.getByRole("tab", { name: title, exact: true }).click({ timeout: 10_000 });
      await expect(page).toHaveURL(tab ? new RegExp(`[?&]tab=${tab}(&|$)`, "u") : new RegExp(`${HOME}/apps$`, "u"));
      await expect(page.getByRole("main", { name: "BotApp Center" })).toBeVisible();
    }
  }))
});
/** `screen`, opened on the fixture home's shell, loaded first: a group's first screen that opens over it. */
const overShell = (screen: Screen): Screen => ({
  ...screen,
  open: async (page) => {
    await openShell(page);
    await screen.open(page);
  }
});

// Groups of screens that only read the fixture home, its account and Mercbot's own pages. A group's first screen loads
// the page; each next one is reached from it as a person reaches it (a section, a tab, a link, a dialog), so a group
// loads Mercbot once. Each screen is read in each scheme and at each width all the same. A group holds two screens, or
// three short ones, and a screen with many texts (Get BotApps, a dialog over the shell) one or two: on a busy machine a
// screen's reads take 4 to 7 s, and twice that in a whole run, so a group stays well inside a test's 30 s (test pass,
// 2026-12-12: groups of three, the shell's dialogs and BotApp Center's first three tabs, took 18 to 22 s beside eight
// other specs and 33 to 37 s in a whole run; Settings in four groups of three or four, 12 to 15 s beside them; grouped as
// now, 2.7 to 15 s beside them).
const GROUPS: Group[] = [
  {
    name: "Vera's chat and her card",
    screens: [
      {
        name: "Vera's chat, with a view's card",
        open: async (page) => {
          await openShell(page, `?bot=${(await botNamed(page, "Vera")).id}`);
          await expect(page.getByRole("button", { name: "Open view Contacts by stage" }).getByText("Total").first()).toBeVisible();
        }
      },
      {
        name: "Vera's card",
        open: async (page) => {
          await shell.chatChip(page, "Vera").click({ timeout: 10_000 });
          await expect(shell.details(page, "Vera's card")).toBeVisible();
        }
      }
    ]
  },
  {
    name: "Search",
    screens: [overShell(shellDialog("Search", async (page) => {
      await page.keyboard.press("Control+k");
      await expect(page.getByRole("dialog", { name: "Search" }).getByRole("combobox", { name: "Search" })).toBeVisible();
    }))]
  },
  {
    name: "the shell's Add bots and New room",
    screens: [
      overShell(shellDialog("Add bots", (page) => shell.section(page, "Bots").getByRole("button", { name: "Add bots", exact: true }).click({ timeout: 10_000 }))),
      shellDialog("New room", (page) => shell.section(page, "Rooms").getByRole("button", { name: "New room", exact: true }).click({ timeout: 10_000 }))
    ]
  },
  {
    name: "the shell's New home",
    screens: [overShell(shellDialog("New home", async (page) => {
      await shell.sidebar(page).getByRole("button", { name: /^Home: .+\. Switch home$/u }).click({ timeout: 10_000 });
      await page.getByText("Create a home").click({ timeout: 10_000 });
      await expect(page.getByRole("dialog", { name: "New home" }).getByRole("heading", { name: "New home" })).toBeVisible();
    }))]
  },
  {
    name: "Files",
    screens: [{
      name: "Files",
      open: async (page) => {
        await page.goto(`${HOME}/files`);
        // The page's places, and none of its rows still loading (Vuetify's skeleton is an alert named by its loading words).
        await expect(page.getByRole("navigation", { name: "Places" })).toBeVisible();
        await expect(page.getByRole("main").getByRole("alert", { name: "Loading..." })).toHaveCount(0);
      }
    }]
  },
  ...APPS_TABS.map((tabs) => appsTabsGroup(`BotApp Center's ${tabs.map(([, title]) => title).join(" and ")}`, tabs)),
  onePage("The Contacts app", `${HOME}/apps/contacts`, (page) => page.getByRole("columnheader").first()),
  onePage("The Orders app", `${HOME}/apps/orders`, (page) => page.getByRole("columnheader").first()),
  // Its totals' grand total, which shows once they're read.
  onePage("The Reports app", `${HOME}/apps/reports`, (page) => page.getByText("Total", { exact: true }).last()),
  {
    name: "The Contacts app with its chat open",
    screens: [{
      // The app's chat open (D-147), Ask in the bar drawn as open. Its bot is the home's main bot, which the shell makes
      // as it first opens. On a computer the chat is beside the app and the whole screen is read; on a phone it lies over
      // the app, a temporary drawer, and only it is read, as a dialog is (a locator found again at each read).
      name: "The Contacts app with its chat open",
      open: async (page) => {
        await openShell(page);
        await page.goto(`${HOME}/apps/contacts`);
        await expect(page.getByRole("columnheader").first()).toBeVisible();
        await page.getByRole("button", { name: /^Ask Mercbot/u }).click();
        await expect(page.getByRole("region", { name: "Chat with Mercbot" })).toBeVisible();
      },
      scope: (page) => page.locator("body:not(:has(.app-frame__chat.v-navigation-drawer--temporary)), .app-frame__chat.v-navigation-drawer--temporary")
    }]
  },
  // The table's page, once its title (the table's name) shows.
  onePage("The Contacts table's data", `${HOME}/apps/data/contacts`, (page) => page.getByRole("heading", { level: 1 })),
  // Settings, each section from its list, as a person opens them.
  ...SETTINGS_GROUPS.map((sections) => settingsGroup(`Settings from ${sections[0][1]} to ${sections.at(-1)![1]}`, sections)),
  {
    // Your account from Settings' General's Your account, as a person opens it, and each of its sections from the
    // page's list.
    name: "your account",
    screens: [
      {
        name: "Your account",
        open: async (page) => {
          await openSettings(page, "general");
          await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Your account", exact: true }).click({ timeout: 10_000 });
          await expect(page).toHaveURL(/\/account(?:[?#].*)?$/u);
        }
      },
      ...[["Profile", "profile"], ["Your homes", "homes"], ["Preferences", "preferences"], ["Notifications", "notifications"]]
        .map(([section, path]): Screen => ({ name: `Your account: ${section}`, open: (page) => accountSection(page, section, path) }))
    ]
  },
  {
    name: "Help and a help page",
    screens: [
      {
        name: "Help",
        open: async (page) => {
          await page.goto("/help");
          await expect(page.getByRole("navigation", { name: "Help pages" })).toContainText("Getting started");
        }
      },
      {
        name: "A help page",
        open: async (page) => {
          await page.getByRole("navigation", { name: "Help pages" }).getByRole("link", { name: "Running your own copy of Mercbot", exact: true }).click({ timeout: 10_000 });
          await expect(page).toHaveURL(/\/help\/own-copy$/u);
          await expect(page.getByRole("heading", { level: 1 })).toHaveText("Running your own copy of Mercbot");
        }
      }
    ]
  },
  // The gallery, once its templates' rows show.
  onePage("Templates", "/templates", (page) => page.locator("[data-template-entry]").first()),
  onePage("A template", "/templates/weekly-meal-planner", (page) => page.getByRole("heading", { level: 1, name: "Pantry" }))
];

for (const group of GROUPS) {
  test(`every text on ${group.name} is readable, light and dark, on a phone and a computer`, async ({ page }) => {
    for (const screen of group.screens) {
      await screen.open(page);
      await expectEveryTextReadable(page, screen.name, screen.scope?.(page));
      await screen.leave?.(page);
    }
  });
}

// A room in a home of the test's own: its people's and its bot's messages, Mercbot's own line and its details beside
// them, then a member's card. The home goes when the test ends.
test("every text of a room, its details and a member's card is readable, light and dark, on a phone and a computer", async ({ page }) => {
  await page.goto(HOME);
  const knex = connectTestDb();
  const home = await homeWithBen(page, knex);
  cleanup.after(async () => {
    await home.remove();
    await knex.destroy();
  });
  const title = `Allotment ${home.stamp}`;
  const room = await seedChat(knex, { homeId: home.homeId, title, people: [home.owner, home.ben], bots: [home.chef], madeBy: home.owner });
  await seedMessages(knex, {
    homeId: home.homeId,
    chatId: room.id,
    rows: [
      { kind: "event", userId: home.owner, body: { event: "room_started", text: "You started this room.", authorName: "You" } },
      { body: { text: "Could you plan Saturday's dinner for four?" }, userId: home.owner },
      { body: { text: "**Saturday's dinner**\n\n- Soup to start\n- Mushroom risotto\n- Pears in red wine\n\nThe risotto needs `320 g` of rice; see [the recipe](https://example.test/risotto)." }, botId: home.chef },
      { body: { text: "Sounds good, I'll bring the pears." }, userId: home.ben }
    ]
  });

  await openShell(page, `?chat=${room.id}`, home.path);
  await expect(shell.chat(page).getByText("Sounds good, I'll bring the pears.")).toBeVisible();
  // Details start closed in a new browser (shellPreferences.js detailsOpen), and its button opens them.
  const details = shell.details(page, "Chat details");
  await expect(details).toBeHidden();
  await shell.chatChip(page, title).click({ timeout: 10_000 });
  await expect(details).toBeVisible();
  await expectEveryTextReadable(page, "A room and its details");

  await page.goto(`${home.path}?chat=${room.id}&member=person:${home.ben}`);
  await expect(shell.details(page, "Ben Rossi's card")).toBeVisible();
  await expectEveryTextReadable(page, "A member's card");
});

// The checks see a screen's text: a text no one can read, put at the top of a help page's article, is named by both;
// readable.ts names a field's value and its placeholder too, which are no text nodes.
test("both checks name an unreadable text on a help page, and readable.ts a field's value and placeholder", async ({ page }) => {
  await page.goto("/help/own-copy");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Running your own copy of Mercbot");
  const article = page.getByRole("article");
  await article.evaluate((element) => element.insertAdjacentHTML("afterbegin", [
    "<style>#unreadable-placeholder::placeholder { color: #f2f2f2; opacity: 1 }</style>",
    `<p style="color: #f2f2f2; margin: 16px">An unreadable text</p>`,
    `<input aria-label="Value" value="An unreadable value" style="color: #f2f2f2; background: #fff">`,
    `<input id="unreadable-placeholder" aria-label="Placeholder" placeholder="An unreadable placeholder" style="background: #fff">`
  ].join("")));
  await page.emulateMedia({ colorScheme: "light" });
  const named = (await unreadableTextOnceSettled(page)).join("\n");
  expect(named, "readable.ts names the text").toContain("An unreadable text");
  expect(named, "readable.ts names the field's value").toContain("An unreadable value");
  expect(named, "readable.ts names the field's placeholder").toContain("An unreadable placeholder");
  expect((await axeContrastFindings(page)).join("\n"), "axe names it").toContain("An unreadable text");
});

// A colour changed with reduced motion, whose rule gives every element's transitions 1 ms (JSKIT's material.css), goes
// down the page one level of elements a frame, each child's transition starting once its parent's ends: the read finishes
// them all, however deep the page (a scheme changed over a sidebar's bot faces left 20 rounds part way on a slow machine).
test("the read settles a colour going down 80 levels of elements with reduced motion", async ({ page }) => {
  await page.goto("/help/own-copy");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Running your own copy of Mercbot");
  await page.emulateMedia({ reducedMotion: "reduce" });
  const deepest = await page.locator("body").evaluate(async (body) => {
    const top = document.createElement("div");
    top.style.color = "rgb(0, 0, 0)";
    body.append(top);
    let deepest: HTMLElement = top;
    for (let level = 0; level < 80; level += 1) deepest = deepest.appendChild(document.createElement("span"));
    deepest.id = "deepest";
    deepest.textContent = "Deep";
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    top.style.color = "rgb(255, 255, 255)";
    return getComputedStyle(deepest).transitionDuration;
  });
  expect(deepest, "reduced motion gives it a transition").toBe("0.001s");
  expect(stillAnimatingFindings(await settledScreen(page))).toEqual([]);
  await expect(page.locator("#deepest")).toHaveCSS("color", "rgb(255, 255, 255)");
});

// A screen that never settles is a finding, not read part way: an animation that starts again each time it's finished.
test("the read names a screen whose animation starts again however often it's finished", async ({ page }) => {
  await page.goto("/help/own-copy");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Running your own copy of Mercbot");
  await page.getByRole("heading", { level: 1 }).evaluate((heading) => {
    const again = () => {
      heading.animate([{ opacity: 0.5 }, { opacity: 1 }], 1000).onfinish = again;
    };
    again();
  });
  expect(stillAnimatingFindings(await settledScreen(page))).toEqual([
    `still animating after its animations were finished ${FINISH_ROUNDS} times, so its colours would be read part way: an animation on h1.mb-help__title`
  ]);
});
