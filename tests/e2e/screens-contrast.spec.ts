import type { Locator } from "@playwright/test";
import { HOME, botNamed, connectTestDb, expect, homeWithBen, openShell, seedChat, seedMessages, shell, test, type Page } from "./harness";
import { axeContrastFindings, expectAxeContrast } from "./axe";
import { expectReadable, inEachSchemeAndWidth, unreadableTextOnceSettled } from "./readable";

// Every text on Mercbot's screens is readable: each screen, light and dark, at a phone's width and a computer's, has
// every text against what it is drawn on judged twice, by readable.ts (each text node and field value against its
// ancestors' backgrounds, composed) and by axe's colour contrast rule (axe.ts: what the browser draws at the text, a
// text axe can't decide counted past a few, so a layer that hid the screen's texts from axe fails it). Soft, so one run
// lists every screen's findings. The screens are the fixture home's (its chats with Vera, Files, Apps and their data,
// each Settings section), account settings, help, the templates and the dialogs a person opens from the shell, and a
// home of the test's own for a room's messages, its details and a member's card. A dialog's texts are read in the
// dialog: what lies under its scrim is the screen it opened over, read on its own.
// Run with: vibe64-helper playwright --target test-app test tests/e2e/screens-contrast.spec.ts
// Any refused API call from the page, one with no answer, or JSKIT's error dialog, fails the test (harness.ts).
test.use({ apiGuard: true });

/**
 * Both checks of the screen as it is shown now, or of `scope` in it, in each scheme and at each width (readable.ts,
 * inEachSchemeAndWidth).
 */
async function expectEveryTextReadable(page: Page, screen: string, scope?: Locator) {
  await inEachSchemeAndWidth(page, async (where) => {
    await expectReadable(page, `${screen}, ${where}`, scope);
    await expectAxeContrast(page, `${screen}, ${where}`, scope);
  });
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
  await expect(page.getByRole("dialog", { name: "Settings" }).locator(".mb-settings__title")).toHaveText(title);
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

// Groups of screens that only read the fixture home, its account and Mercbot's own pages. A group's first screen loads
// the page; each next one is reached from it as a person reaches it (a section, a tab, a link, a dialog), so a group
// loads Mercbot once. Each screen is read in each scheme and at each width all the same.
const SETTINGS = [
  ["general", "General"], ["computer", "Computer"], ["permissions", "Permissions"], ["files", "Files"], ["templates", "Templates"],
  ["main-bot", "Main bot and Builder"], ["common-knowledge", "Bots' common knowledge"], ["recurring-tasks", "Recurring tasks"],
  ["vault", "Vault"], ["usage", "Spending"], ["link", "Mercbot account"], ["about", "About"]
] as const;
const APPS_TABS = [["", "My BotApps"], ["activity", "Activity"], ["templates", "Get BotApps"], ["scripts", "Scripts"], ["look", "Look"]] as const;

const GROUPS: Array<{ name: string; screens: Screen[] }> = [
  {
    name: "Vera's chat, her card and the shell's dialogs",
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
          await shell.chat(page).getByRole("button", { name: "Vera details" }).click({ timeout: 10_000 });
          await expect(shell.details(page, "Vera's card")).toBeVisible();
        }
      },
      {
        name: "Search",
        open: async (page) => {
          await page.keyboard.press("Control+k");
          await expect(page.getByRole("dialog").getByRole("combobox").or(page.getByRole("dialog").getByRole("textbox")).first()).toBeVisible();
        },
        scope: (page) => page.getByRole("dialog"),
        leave: async (page) => {
          await page.keyboard.press("Escape");
          await expect(page.getByRole("dialog")).toHaveCount(0);
        }
      },
      shellDialog("Add bots", (page) => shell.section(page, "Bots").getByRole("button", { name: "Add bots", exact: true }).click({ timeout: 10_000 })),
      shellDialog("New room", (page) => shell.section(page, "Rooms").getByRole("button", { name: "New room", exact: true }).click({ timeout: 10_000 })),
      shellDialog("New home", async (page) => {
        await shell.sidebar(page).getByRole("button", { name: /^Home: .+\. Switch home$/u }).click({ timeout: 10_000 });
        await page.getByText("Create a home").click({ timeout: 10_000 });
        await expect(page.getByRole("dialog", { name: "New home" }).getByRole("heading", { name: "New home" })).toBeVisible();
      })
    ]
  },
  {
    name: "Files",
    screens: [{
      name: "Files",
      open: async (page) => {
        await page.goto(`${HOME}/files`);
        await expect(page.locator(".mb-files")).toBeVisible();
        await expect(page.locator(".mb-files__skeleton")).toHaveCount(0);
      }
    }]
  },
  {
    name: "BotApp Center's tabs",
    screens: APPS_TABS.map(([tab, title], at): Screen => ({
      name: `Apps${tab ? ` (${tab})` : ""}`,
      open: async (page) => {
        if (at === 0) await page.goto(`${HOME}/apps`);
        else await page.getByRole("tab", { name: title, exact: true }).click({ timeout: 10_000 });
        await expect(page).toHaveURL(tab ? new RegExp(`[?&]tab=${tab}(&|$)`, "u") : new RegExp(`${HOME}/apps$`, "u"));
        await expect(page.locator(".apps-home__main")).toBeVisible();
      }
    }))
  },
  {
    name: "The Contacts app",
    screens: [{
      name: "The Contacts app",
      open: async (page) => {
        await page.goto(`${HOME}/apps/contacts`);
        await expect(page.locator("thead th").first()).toBeVisible();
      }
    }]
  },
  {
    name: "The Orders app",
    screens: [{
      name: "The Orders app",
      open: async (page) => {
        await page.goto(`${HOME}/apps/orders`);
        await expect(page.locator("thead th").first()).toBeVisible();
      }
    }]
  },
  {
    name: "The Reports app",
    screens: [{
      name: "The Reports app",
      open: async (page) => {
        await page.goto(`${HOME}/apps/reports`);
        await expect(page.locator(".app-node--totals strong").last()).toBeVisible();
      }
    }]
  },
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
        await expect(page.locator("thead th").first()).toBeVisible();
        await page.locator(".app-ask-bot").click();
        await expect(page.getByRole("region", { name: "Chat with Mercbot" })).toBeVisible();
      },
      scope: (page) => page.locator("body:not(:has(.app-frame__chat.v-navigation-drawer--temporary)), .app-frame__chat.v-navigation-drawer--temporary")
    }]
  },
  {
    name: "The Contacts table's data",
    screens: [{
      name: "The Contacts table's data",
      open: async (page) => {
        await page.goto(`${HOME}/apps/data/contacts`);
        await expect(page.locator(".apps-table")).toBeVisible();
      }
    }]
  },
  {
    // Settings, each section from its list, then account settings from General's Account details, as a person opens
    // them, and each of its sections from the page's list: the Bots and Spending sections read the home the page is in.
    name: "Settings and account settings",
    screens: [
      ...SETTINGS.map(([section, title], at): Screen => ({
        name: `Settings: ${section}`,
        open: (page) => (at === 0 ? openSettings(page, section) : settingsSection(page, title)),
        scope: dialogNamed("Settings")
      })),
      {
        name: "Account settings",
        open: async (page) => {
          await settingsSection(page, "General");
          await page.getByRole("dialog", { name: "Settings" }).getByRole("button", { name: "Account details", exact: true }).click({ timeout: 10_000 });
          await expect(page).toHaveURL(/\/account(?:[?#].*)?$/u);
        }
      },
      ...[["Profile", "profile"], ["Preferences", "preferences"], ["Bots", "bots"], ["Spending", "usage"]]
        .map(([section, path]): Screen => ({ name: `Account settings: ${section}`, open: (page) => accountSection(page, section, path) }))
    ]
  },
  {
    name: "Help and a help page",
    screens: [
      {
        name: "Help",
        open: async (page) => {
          await page.goto("/help");
          await expect(page.locator(".mb-help__nav")).toContainText("Getting started");
        }
      },
      {
        name: "A help page",
        open: async (page) => {
          await page.locator(".mb-help__nav").getByRole("link", { name: "Running your own copy of Mercbot", exact: true }).click({ timeout: 10_000 });
          await expect(page).toHaveURL(/\/help\/own-copy$/u);
          await expect(page.locator(".mb-help h1")).toHaveText("Running your own copy of Mercbot");
        }
      }
    ]
  },
  {
    name: "Templates",
    screens: [{
      name: "Templates",
      open: async (page) => {
        await page.goto("/templates");
        await expect(page.locator(".mb-gallery")).toBeVisible();
      }
    }]
  },
  {
    name: "A template",
    screens: [{
      name: "A template",
      open: async (page) => {
        await page.goto("/templates/weekly-meal-planner");
        await expect(page.locator(".mb-tpage__name")).toBeVisible();
      }
    }]
  }
];

for (const group of GROUPS) {
  test(`every text on ${group.name} is readable, light and dark, on a phone and a computer`, async ({ page }) => {
    // A screen takes about 4 s, most of it its four reads: a group is bounded at 10 s a screen, a test's 60 s at least.
    test.setTimeout(Math.max(60_000, 10_000 * group.screens.length));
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
  try {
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
    const details = shell.details(page, "Chat details");
    if (!(await details.isVisible())) await shell.chat(page).getByRole("button", { name: `${title} details` }).click({ timeout: 10_000 });
    await expect(details).toBeVisible();
    await expectEveryTextReadable(page, "A room and its details");

    await page.goto(`${home.path}?chat=${room.id}&member=person:${home.ben}`);
    await expect(shell.details(page, "Ben Rossi's card")).toBeVisible();
    await expectEveryTextReadable(page, "A member's card");
  } finally {
    await home.remove();
    await knex.destroy();
  }
});

// The checks see a screen's text: a text no one can read, put at the top of a help page's article, is named by both.
test("both checks name an unreadable text on a help page", async ({ page }) => {
  await page.goto("/help/own-copy");
  await expect(page.locator(".mb-help__title")).toHaveText("Running your own copy of Mercbot");
  const article = page.locator(".mb-help__article");
  await article.evaluate((element) => element.insertAdjacentHTML("afterbegin", `<p style="color: #f2f2f2; margin: 16px">An unreadable text</p>`));
  await page.emulateMedia({ colorScheme: "light" });
  expect((await unreadableTextOnceSettled(page)).join("\n"), "readable.ts names it").toContain("An unreadable text");
  expect((await axeContrastFindings(page)).join("\n"), "axe names it").toContain("An unreadable text");
});
