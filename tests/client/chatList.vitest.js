import { h } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSidebarModel, toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { rule, stylesOf } from "./componentStyles.js";
import { keyEvent } from "./ssrPresses.js";
import { PLACE_ALERT, rendered, textOf } from "./ssrRendered.js";

// The sidebar as it renders (D-112, plan 4.1, D-135, D-207): the person's pinned chats with people and bots as tiles,
// dragged to reorder; then Rooms (the everyone chat its first row, with a pin mark and never dragged, then the pinned
// rooms, dragged to reorder, then each section's rows, then the public rooms
// the person isn't in, faded), People and Bots, each with its + and folding by its title; every row one line, its latest
// message in its description; archived
// bots under Archived bots, archived rooms under Archived chats, read-only, and hidden ones under Hidden chats, each
// listed once opened; and the top row of Search, then the BotApp Center and Home files rows, with no Team and no "New chat
// or bots". The sidebar's
// own entries (home switcher, Files, Apps, the account) are stand-ins; what the menus offer is shellParts' to test.
const stub = vi.hoisted(() => (vue, name) => ({ default: vue.defineComponent({ name, inheritAttrs: false, setup: () => () => vue.h("div", { "data-stub": name }) }) }));
vi.mock("../../src/components/mercbot/MercbotHomeSwitcher.vue", async () => stub(await import("vue"), "MercbotHomeSwitcher"));
vi.mock("../../src/components/mercbot/MercbotAccountMenu.vue", async () => stub(await import("vue"), "MercbotAccountMenu"));
vi.mock("../../src/components/files/MercbotFilesEntry.vue", async () => stub(await import("vue"), "MercbotFilesEntry"));
vi.mock("../../src/components/apps/MercbotAppsEntry.vue", async () => stub(await import("vue"), "MercbotAppsEntry"));
// The person's pinned apps, as the sidebar reads them (usePinnedApps), in pin order.
vi.mock("../../src/components/apps/usePinnedApps.js", async () => {
  const { ref } = await import("vue");
  const app = (id, name, icon) => ({ id, name, slug: name.toLowerCase().replace(/ /gu, "-"), icon, color: "#335599", picture: null, selected: false });
  return { usePinnedApps: () => ({ pinned: ref([app("a1", "Pet care", "pets"), app("a2", "Budget", "savings")]), open: () => {} }) };
});

const { default: MercbotChatList } = await import("../../src/components/mercbot/MercbotChatList.vue");
const { default: MercbotSidebar } = await import("../../src/components/mercbot/MercbotSidebar.vue");

/** A component's HTML (ssrRendered.js rendered). */
const htmlOf = async (component, props) => (await rendered(component, props)).html;
/** Each button, in order: its words, its aria-label, its classes and the rest of its attributes. */
const buttons = (html) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/gu)].map(([, attributes, inside]) => ({
  attributes,
  inside,
  text: textOf(inside),
  label: /aria-label="([^"]*)"/u.exec(attributes)?.[1] ?? null,
  classes: (/class="([^"]*)"/u.exec(attributes)?.[1] ?? "").split(" ")
}));
/** The list from the top, in order: each section, heading and row, as "section <name>", "heading <name>", "row <name>",
 * and the "N more" and "+ …" buttons as "more <words>". */
const outline = (html) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>|<span class="mb-header__label">([^<]*)</gu)].flatMap(([, attributes, inside, heading]) => {
  if (heading !== undefined) return [`heading ${heading}`];
  const [entry] = buttons(`<button${attributes}>${inside}</button>`);
  if (entry.classes.includes("mb-section__title")) return [`section ${/mb-section__label">([^<]*)</u.exec(inside)?.[1]}`];
  if (entry.classes.includes("mb-header")) return [`heading ${/mb-header__label">([^<]*)</u.exec(inside)?.[1]}`];
  if (entry.classes.includes("mb-row")) return [`row ${entry.label}${entry.classes.includes("mb-row--faded") ? " (faded)" : ""}`];
  if (entry.classes.includes("mb-more") || entry.classes.includes("mb-foot")) return [`more ${entry.text}`];
  return [];
});
/** Each row's name and its description (what it says on hover): its full name, then its latest message. */
const tips = (html) => buttons(html).filter((entry) => entry.classes.includes("mb-row"))
  .map((entry) => [entry.label, /title="([^"]*)"/u.exec(entry.attributes)?.[1] ?? ""]);
/** Each section's + by its label. */
const pluses = (html) => buttons(html).filter((entry) => ["New room", "Add bots", "Invite people"].includes(entry.label)).map((entry) => entry.label);

const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null };
const SECTIONS = [{ id: "s1", name: "Renovations", collapsed: false }];
let minute = 10;
/** A chat as the server lists it, with the person's own place in it. */
const listed = (id, title, { place = {}, ...extra } = {}) => toChatRow({
  id, kind: "public", title, everyone: false, directBotId: null, archivedAt: null, lastActivityAt: `2026-11-22T10:${minute++}:00.000Z`,
  people: [ANNA, BEN], bots: [CHEF], latest: null, place: { pinPosition: null, sectionId: null, hidden: false, unread: false, ...place }, ...extra
});
const said = (author, preview) => ({ latest: { id: "m1", authorUserId: author.userId ?? null, authorBotId: author.botId ?? null, preview } });
const EVERYONE = listed("1", "Rossi family", { everyone: true });
const KITCHEN = listed("2", "Kitchen reno", { place: { pinPosition: 0 } });
const PARTY = listed("3", "Saturday party", { kind: "private", place: { pinPosition: 1 } });
const BATHROOM = listed("4", "Bathroom", { place: { sectionId: "s1" }, ...said(ANNA, "see you there") });
const GARDEN = listed("5", "Garden", said(BEN, "oak it is"));
const QUOTES = listed("6", "Quotes", said(CHEF, "three quotes in"));
const DIRECT = listed("7", null, { directBotId: "7", people: [ANNA], ...said(CHEF, "here's the plan") });
const BOILER = listed("8", "Boiler", { place: { hidden: true } });
const OLD_FLAT = listed("9", "Old flat", { archivedAt: "2026-11-20T10:00:00.000Z" });

const PEOPLE = [{ id: "1", name: "Anna Rossi" }, { id: "2", name: "Ben Rossi" }];
const BOTS = [{ id: "7", name: "Chef", color: "#E65100", shape: "cloud", isMain: true, archivedAt: null }];
const PULSE = { id: "9", name: "Pulse", color: "#1E86FC", shape: "cloud", isMain: false, archivedAt: "2026-11-20T10:00:00.000Z" };

/** The list, as the sidebar shows it for `chats` in a home of Anna (looking) and Ben, with Chef. */
function list(chats, { sections = [], hiddenExpanded = false, archivedExpanded = false, people = PEOPLE, bots = BOTS, membersFailed = false, publicRooms = [], folded = {}, more = {}, ...props } = {}) {
  const model = buildSidebarModel({ chats, sections, publicRooms, people, bots, membersFailed, me: "1", folded, more, hiddenExpanded, archivedExpanded });
  return htmlOf(MercbotChatList, { model, sections, me: "1", hiddenExpanded, archivedExpanded, folded, homeName: "Rossi family", ...props });
}

// The language the file starts with, which a test that chooses one gives back.
const LANGUAGE = shellPreferences.language;
afterEach(() => {
  vi.useRealTimers();
  shellPreferences.language = LANGUAGE;
});

describe("the chat list", () => {
  it("shows a pinned chat with a bot at the top, then Rooms: the everyone chat, which can't be dragged, the pinned rooms in pin order, the rest; then People and Bots", async () => {
    const pinnedDirect = listed("7", null, { directBotId: "7", people: [ANNA], place: { pinPosition: 2 } });
    const html = await list([pinnedDirect, BATHROOM, PARTY, KITCHEN, EVERYONE], { sections: SECTIONS });
    expect(outline(html)).toEqual([
      "row Chef",
      "section Rooms",
      "row Rossi family",
      "row Kitchen reno",
      "row Saturday party, private",
      "heading Renovations",
      "row Bathroom",
      "heading Unassigned",
      "section People",
      "row Ben Rossi",
      "section Bots",
      "row Chef"
    ]);
    const pinned = ["Rossi family", "Kitchen reno", "Saturday party, private"];
    const rows = buttons(html).filter((entry) => pinned.includes(entry.label));
    const draggable = Object.fromEntries(rows.map((entry) => [entry.label, /draggable="([^"]*)"/u.exec(entry.attributes)?.[1]]));
    expect(draggable).toEqual({ "Rossi family": "false", "Kitchen reno": "true", "Saturday party, private": "true" });
    expect(rows.filter((entry) => entry.inside.includes("mb-row__pin")).map((entry) => entry.label).toSorted(), "each with its pin mark")
      .toEqual(pinned.toSorted());
  });

  it("has no Pinned chats while the everyone chat is the only pinned chat, which is Rooms' first row with a pin mark", async () => {
    const html = await list([GARDEN, EVERYONE]);
    expect(html).not.toContain("aria-label=\"Pinned chats\"");
    expect(outline(html).slice(0, 3)).toEqual(["section Rooms", "row Rossi family", "row Garden"]);
    const marked = buttons(html).filter((entry) => entry.classes.includes("mb-row") && entry.inside.includes("mb-row__pin")).map((entry) => entry.label);
    expect(marked, "the pin mark is the everyone chat's alone").toEqual(["Rossi family"]);
  });

  it("draws each row on one line, its latest message with who wrote it in its description, but in a direct chat", async () => {
    const html = await list([BATHROOM, GARDEN, QUOTES, DIRECT]);
    expect(tips(html)).toEqual([
      ["Quotes", "Quotes\nChef: three quotes in"],
      ["Garden", "Garden\nBen: oak it is"],
      ["Bathroom", "Bathroom\nYou: see you there"],
      ["Ben Rossi", "Ben Rossi"],
      ["Chef", "Chef\nhere's the plan"]
    ]);
    expect(html, "no preview line").not.toContain("mb-row__preview");
  });

  it("shows a bot's template name after its name, cut first, with the template and its line in its description", async () => {
    const meals = { ...BOTS[0], template: { tag: "meals", source: "library", description: "Plans the week's meals and the shopping." } };
    const plain = { id: "8", name: "Otto", color: "#1E86FC", shape: "cloud", isMain: false, archivedAt: null, template: null };
    const html = await list([DIRECT], { bots: [meals, plain] });
    const rows = buttons(html).filter((entry) => entry.classes.includes("mb-row") && ["Chef", "Otto"].includes(entry.label));
    expect(rows.map((entry) => entry.label), "the accessible name stays the bot's name").toEqual(["Chef", "Otto"]);
    expect(rows.map((entry) => entry.text)).toEqual(["Chef meals", "Otto"]);
    expect(rows[0].inside.replace(/<!--[\s\S]*?-->/gu, ""), "the name, then the template's").toMatch(/<span class="mb-row__name">Chef<\/span><span class="mb-row__detail mb-text-12" aria-hidden="true">meals<\/span>/u);
    expect(rows[1].inside, "no template, the name alone").not.toContain("mb-row__detail");
    expect(tips(html).filter(([label]) => ["Chef", "Otto"].includes(label))).toEqual([
      ["Chef", "Chef\nhere's the plan\nTemplate meals: Plans the week's meals and the shopping."],
      ["Otto", "Otto"]
    ]);
  });

  // ui-style.md section 10: every control the keyboard reaches shows the 2px secondary ring; section 8: rows that slide
  // when they reorder stay still when reduced motion is asked for.
  it("rings a section heading when the keyboard is on it", () => {
    const ring = /([^{}]+)\{\s*outline: 2px solid rgb\(var\(--v-theme-secondary\)\);\s*outline-offset: -2px;\s*\}/gu;
    const ringed = [...stylesOf("MercbotChatList.css").matchAll(ring)].flatMap(([, selectors]) => selectors.split(",").map((selector) => selector.trim()));
    expect(ringed).toEqual(expect.arrayContaining([".mb-header--toggle:focus-visible"]));
  });

  it("slides no rows as they reorder when reduced motion is asked for", () => {
    expect(stylesOf("MercbotChatList.css")).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.mb-reorder-move \{\s*transition: none;\s*\}\s*\}/u);
  });

  it("styles the template name muted and smaller, shrinking long before the bot's name", () => {
    const source = stylesOf("MercbotSidebarRow.vue");
    expect(rule(source, ".mb-row__name")).toMatchObject({ flex: "0 1 auto" });
    expect(rule(source, ".mb-row__detail")).toMatchObject({ flex: "0 1000 auto", color: "rgb(var(--v-theme-on-surface-variant))", "text-overflow": "ellipsis" });
  });

  it("gives Rooms its New room and Bots its Add bots, with a + … row while each is empty, and People the + a copy gives", async () => {
    const empty = await list([], { bots: [] });
    expect(pluses(empty)).toEqual(["New room", "Add bots"]);
    expect(outline(empty)).toEqual(["section Rooms", "more + New room", "section People", "row Ben Rossi", "section Bots", "more + Add bots"]);
    const invite = { component: { props: { homeName: String }, render() { return h("button", { "aria-label": "Invite people", "data-home": this.homeName }); } } };
    const withInvite = await list([KITCHEN], { peopleActions: [invite] });
    expect(pluses(withInvite)).toEqual(["New room", "Invite people", "Add bots"]);
    expect(withInvite).toContain("data-home=\"Rossi family\"");
  });

  // As the shell opens, the home's people and bots are still on their way (useTeam): Bots holds rows in their shape, never
  // its empty "+ Add bots", and People waits for them, since a home with one person has none.
  it("holds Bots' rows in their shape while the home's people and bots load, with no + Add bots and no People yet", async () => {
    const loading = await list([KITCHEN], { people: null, bots: null });
    expect(outline(loading)).toEqual(["section Rooms", "row Kitchen reno", "section Bots"]);
    expect(loading.match(/class="v-skeleton-loader[^"]*mb-row-skeleton/gu)).toHaveLength(2);
    expect(loading).toMatch(/<ul class="mb-rows" aria-busy="true" aria-label="Loading bots">/u);
  });

  // A read that failed before they answered is not a home without bots: Bots says so in place, with Try again, which asks
  // the shell to read them again (the command loadTeam), and People and + Add bots wait for the answer.
  it("says in Bots that the home's people and bots didn't load, with Try again, instead of the empty + Add bots", async () => {
    const failed = await list([KITCHEN], { people: [], bots: null, membersFailed: true });
    expect(outline(failed)).toEqual(["section Rooms", "row Kitchen reno", "section Bots"]);
    expect(textOf(failed)).toContain("Your home's people and bots didn't load. Try again");
    expect(failed).toMatch(PLACE_ALERT);
    expect(buttons(failed).filter((entry) => entry.text === "Try again")).toHaveLength(1);
    expect(failed).not.toContain("mb-row-skeleton");
  });

  it("has no People when the person is the home's only one, unless a copy's + lets them invite someone", async () => {
    const alone = await list([KITCHEN], { people: [PEOPLE[0]] });
    expect(outline(alone)).toEqual(["section Rooms", "row Kitchen reno", "section Bots", "row Chef"]);
    const invite = { component: { render: () => h("button", { "aria-label": "Invite people" }) } };
    expect(outline(await list([KITCHEN], { people: [PEOPLE[0]], peopleActions: [invite] })))
      .toEqual(["section Rooms", "row Kitchen reno", "section People", "section Bots", "row Chef"]);
  });

  it("lists the public rooms the person isn't in after their own, faded, and more than three under N more public rooms", async () => {
    const rooms = ["21", "22", "23", "24"].map((id) => listed(id, `Room ${id}`, { place: null }));
    expect(outline(await list([GARDEN], { publicRooms: rooms.slice(0, 2), bots: [] })).slice(0, 4))
      .toEqual(["section Rooms", "row Garden", "row Room 22 (faded)", "row Room 21 (faded)"]);
    const four = outline(await list([GARDEN], { publicRooms: rooms, bots: [] }));
    expect(four.slice(0, 3)).toEqual(["section Rooms", "row Garden", "more 4 more public rooms"]);
    const opened = outline(await list([GARDEN], { publicRooms: rooms, bots: [], more: { rooms: true } }));
    expect(opened.slice(0, 7)).toEqual(["section Rooms", "row Garden", "row Room 24 (faded)", "row Room 23 (faded)", "row Room 22 (faded)", "row Room 21 (faded)", "more Show fewer"]);
  });

  it("folds a section by its title, keeping what needs the person and counting the rest", async () => {
    const news = listed("10", "News", { place: { unread: true } });
    const html = await list([GARDEN, QUOTES, news], { folded: { rooms: true, bots: true } });
    expect(outline(html)).toEqual(["section Rooms", "row News, unread", "section People", "row Ben Rossi", "section Bots"]);
    const titles = buttons(html).filter((entry) => entry.classes.includes("mb-section__title"));
    expect(titles.map((entry) => [entry.text, /aria-expanded="([^"]*)"/u.exec(entry.attributes)?.[1]])).toEqual([
      ["Rooms 2", "false"], ["People", "true"], ["Bots 1", "false"]
    ]);
  });

  it("keeps the bots that have left under Archived bots, closed until opened, each opening its card", async () => {
    shellPreferences.language = "en-GB";
    // The day it left is written without its year within the year it left (archiveBot.js leftLine): today is that year's.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T12:00:00Z"));
    const closed = await list([KITCHEN], { bots: [...BOTS, PULSE] });
    expect(outline(closed).slice(-2)).toEqual(["row Chef", "more Archived bots 1"]);
    const opened = await list([KITCHEN], { bots: [...BOTS, PULSE], more: { archivedBots: true } });
    expect(outline(opened).slice(-2)).toEqual(["more Archived bots", "row Pulse, archived (faded)"]);
    expect(tips(opened).at(-1)).toEqual(["Pulse, archived", "Pulse\nBot · left 20 Nov"]);
  });

  // A home of just Anna and no bots: the pinned rows and what's after the three sections.
  const apart = (html) => outline(html).filter((entry) => !/^(section|more) /u.test(entry));

  it("lists archived chats under Archived chats once it's opened, each read-only", async () => {
    const closed = await list([KITCHEN, OLD_FLAT], { people: [PEOPLE[0]], bots: [] });
    expect(apart(closed)).toEqual(["row Kitchen reno", "heading Archived chats"]);
    expect(textOf(closed)).toContain("Archived chats 1");
    const opened = await list([KITCHEN, OLD_FLAT], { people: [PEOPLE[0]], bots: [], archivedExpanded: true });
    expect(apart(opened)).toEqual(["row Kitchen reno", "heading Archived chats", "row Old flat, archived (faded)"]);
    expect(tips(opened).at(-1), "after the pinned row").toEqual(["Old flat, archived", "Old flat\nArchived · read-only"]);
  });

  it("lists hidden chats under Hidden chats once it's opened", async () => {
    const closed = await list([KITCHEN, BOILER], { people: [PEOPLE[0]], bots: [] });
    expect(apart(closed)).toEqual(["row Kitchen reno", "heading Hidden chats"]);
    expect(textOf(closed)).toContain("Hidden chats 1");
    expect(apart(await list([KITCHEN, BOILER], { people: [PEOPLE[0]], bots: [], hiddenExpanded: true })))
      .toEqual(["row Kitchen reno", "heading Hidden chats", "row Boiler"]);
  });
});

describe("the sidebar", () => {
  const sidebar = (chats, props = {}) => htmlOf(MercbotSidebar, {
    model: buildSidebarModel({ publicRooms: [], chats, sections: [], people: PEOPLE, bots: BOTS, me: "1" }), sections: [], me: "1", width: 280,
    displayName: "Anna Rossi", initials: "AR", ...props
  });

  // BotApp Center and Home files are rows of their own under the top row (the person, 29 Nov: apps are central to
  // Mercbot, so they are named rows, not small buttons).
  it("has the home switcher and Search in its top row, then BotApp Center and Home files, and no Team or New chat or bots", async () => {
    const html = await sidebar([KITCHEN]);
    const top = /<div class="mb-sidebar__actions">([\s\S]*?)<ul class="mb-sidebar__places"/u.exec(html)?.[1] ?? "";
    expect([...top.matchAll(/data-stub="([^"]*)"|aria-label="([^"]*)"/gu)].map(([, stub, label]) => stub || label))
      .toEqual(["MercbotHomeSwitcher", "Search"]);
    const places = /<ul class="mb-sidebar__places"[^>]*>([\s\S]*?)<\/ul>/u.exec(html)?.[1] ?? "";
    expect([...places.matchAll(/data-stub="([^"]*)"/gu)].map(([, stub]) => stub)).toEqual(["MercbotAppsEntry", "MercbotFilesEntry"]);
    for (const gone of ["Team", "New chat or bots", "No chats yet."]) expect(html).not.toContain(gone);
  });

  // Pinned apps are a list of their own, above People (the person, 28 Nov): the header keeps only the Apps link, so the
  // home's name has room.
  it("lists pinned apps as their own section between Rooms and People, each a row with its picture and name", async () => {
    const order = outline(await sidebar([KITCHEN]));
    expect(order.filter((entry) => entry.startsWith("section "))).toEqual(["section Rooms", "section Apps", "section People", "section Bots"]);
    const at = order.indexOf("section Apps");
    expect(order.slice(at + 1, order.indexOf("section People"))).toEqual(["row Pet care", "row Budget"]);
  });

  it("keeps a face for each room, person and bot shown in the compact rail, with no + of its own", async () => {
    const html = await sidebar([KITCHEN, GARDEN], { compact: true });
    const rail = [...html.matchAll(/<button type="button" class="mb-bot[^"]*"[^>]*aria-label="([^"]*)"/gu)].map(([, label]) => label);
    expect(rail, "Ben shows: People has seven or fewer").toEqual(["Kitchen reno", "Garden", "Ben Rossi", "Chef"]);
    expect(html).not.toContain("New chat or bots");
  });
});

// Every person in the home sees its apps (D-35, 2026-12-07); the + that gets more (Get BotApps) is for those who may
// install them, the home's owners and admins (the apps list's canManage), and past seven apps the rest are "N more",
// which opens BotApp Center.
describe("the Apps section's + and more", () => {
  const tile = (id, name) => ({ id, name, slug: name.toLowerCase(), icon: "school", color: "#335599", picture: null, selected: false, unread: false });
  const APPS = [tile("a1", "Budget"), tile("a2", "Notes")];
  const getApps = (html) => buttons(html).filter((entry) => entry.label === "Get BotApps").length;

  it("has no Get BotApps + for someone who may not install apps", async () => {
    expect(getApps(await list([KITCHEN], { apps: APPS, canGetApps: false }))).toBe(0);
  });

  it("has the Get BotApps + for someone who may install apps", async () => {
    expect(getApps(await list([KITCHEN], { apps: APPS, canGetApps: true }))).toBe(1);
  });

  it("ends the section with how many more apps the home has, past the rows it shows", async () => {
    const order = outline(await list([KITCHEN], { apps: APPS, moreApps: 3 }));
    expect(order.slice(order.indexOf("section Apps"), order.indexOf("section People"))).toEqual(["section Apps", "row Budget", "row Notes", "more 3 more"]);
  });

  // The apps tour (D-278) points at the Apps section, then at Calendar's row in it, for everyone in the home.
  it("gives a member who pinned nothing the home's Calendar as a row the apps tour points at", async () => {
    const { sidebarApps } = await vi.importActual("../../src/components/apps/usePinnedApps.js");
    const calendar = { id: "a_cal", slug: "calendar", name: "Calendar", icon: "calendarMonth", color: "#335599", picture: null, kind: "app", liveVersionId: "4" };
    const apps = sidebarApps({ apps: [calendar], pins: [], chats: [], here: "/", addressOf: (entry) => `/apps/${entry.slug}` });
    const html = await list([KITCHEN], { apps, canGetApps: false });
    expect(html).toMatch(/<section[^>]*aria-label="Apps"[^>]*data-tour="apps"/u);
    expect([...html.matchAll(/data-tour="(app-[^"]*)"/gu)].map(([, name]) => name)).toEqual(["app-calendar"]);
  });

  it("counts every app of the section on its folded title", async () => {
    const html = await list([KITCHEN], { apps: APPS, moreApps: 3, folded: { apps: true } });
    expect(/aria-label="Apps"[\s\S]*?mb-header__count">([^<]*)</u.exec(html)?.[1]).toBe("5");
  });

  // Folded, Apps keeps what needs the person as Rooms, People and Bots do: an app whose chat has news, and the app open.
  it("keeps the app with news and the app open when folded, and counts the rest on its title", async () => {
    const apps = [{ ...APPS[0], unread: true }, APPS[1], { ...tile("a3", "Pantry"), selected: true }];
    const html = await list([KITCHEN], { apps, moreApps: 3, folded: { apps: true } });
    const order = outline(html);
    expect([order.slice(order.indexOf("section Apps"), order.indexOf("section People")), /aria-label="Apps"[\s\S]*?mb-header__count">([^<]*)</u.exec(html)?.[1]])
      .toEqual([["section Apps", "row Budget, unread", "row Pantry"], "4"]);
  });
});

describe("the Apps section's app chats", () => {
  // An app's row is an app, not a chat (the owner, 2 Dec): its full name and the unread dot, never its chat's last words.
  it("shows an app's chat news on its row as the unread dot alone, never the bot's last words", async () => {
    const learn = { id: "a_learn", name: "Learn to program", slug: "learn-to-program", icon: "school", color: "#335599", picture: null, selected: false, chatId: "9", unread: true, mentioned: true, detail: "Lesson 4 is ready", opensChat: true };
    const html = await list([KITCHEN], { apps: [learn] });
    const row = buttons(html).find((entry) => entry.label === "Learn to program, unread");
    expect(row.inside).toContain("Learn to program");
    expect(row.inside).not.toContain("Lesson 4 is ready");
    expect(row.inside).not.toContain("Mentioned you");
    expect(row.inside).toContain('aria-label="Unread"');
  });
});

// A row's name is what a screen reader says for the whole button, which hides the marks inside it: so the name says
// them, as the compact rail's faces do (", unread").
describe("a sidebar row's name", () => {
  const nameOf = async (props) => {
    const { default: MercbotSidebarRow } = await import("../../src/components/mercbot/MercbotSidebarRow.vue");
    return buttons(await htmlOf(MercbotSidebarRow, { label: "Kitchen reno", name: "Kitchen reno", ...props }))[0].label;
  };

  it("is its label alone when it has no marks", async () => {
    expect(await nameOf({})).toBe("Kitchen reno");
  });

  it("says it's unread", async () => {
    expect(await nameOf({ unread: true })).toBe("Kitchen reno, unread");
  });

  it("says the person was mentioned there, in place of unread", async () => {
    expect(await nameOf({ unread: true, mentioned: true })).toBe("Kitchen reno, mentioned you");
  });

  it("says what waits for the person there, in place of mentioned and unread", async () => {
    expect(await nameOf({ unread: true, mentioned: true, waiting: "Approve the order" })).toBe("Kitchen reno, waiting for you: Approve the order");
  });

  it("says it has a draft", async () => {
    expect(await nameOf({ draft: true, unread: true })).toBe("Kitchen reno, draft, unread");
  });

  it("keeps saying its marks while the position hints show in their place", async () => {
    expect(await nameOf({ unread: true, hint: 3 })).toBe("Kitchen reno, unread");
  });
});

// A section renamed in place (its menu's Rename): Vuetify's field under its heading, named for a screen reader, with the
// section's name to change. Enter keeps the new name, trimmed; Escape, or a name left empty, keeps the old one.
describe("a section renamed in place", () => {
  /** The list with Renovations being renamed, `typed` into its field, then `keys` pressed: its HTML and its commands. */
  async function renamed(typed, keys = []) {
    vi.stubGlobal("document", { querySelector: () => null });
    const commands = [];
    const model = buildSidebarModel({ chats: [BATHROOM], sections: SECTIONS, publicRooms: [], people: PEOPLE, bots: BOTS, me: "1", folded: {}, more: {} });
    const { html } = await rendered(MercbotChatList, { model, sections: SECTIONS, me: "1", onCommand: (entry) => commands.push(entry) }, (setup) => {
      setup.startSectionRename(SECTIONS[0]);
      if (typed !== null) setup.renameValue = typed;
      for (const name of keys) setup.onRenameKeydown(keyEvent(name));
    });
    return { html, commands };
  }

  it("shows the field, named Section name, with the section's name", async () => {
    const { html } = await renamed(null);
    const field = html.match(/<input[^>]*aria-label="Section name"[^>]*>/u)?.[0] || "";
    expect(/value="([^"]*)"/u.exec(field)?.[1]).toBe("Renovations");
  });

  // The rename box is Vuetify's outlined field (docs/ui-style.md, section 6), which shows its own focused outline: no
  // style of the box's own takes its outline or border away.
  it("is Vuetify's outlined field, which keeps its own focused outline", async () => {
    const { html } = await renamed(null);
    const field = /<div class="(v-field [^"]*)"/u.exec(html.slice(html.indexOf("mb-inline-name--header")))?.[1].split(" ") ?? [];
    const boxRules = [...stylesOf("MercbotChatList.css").matchAll(/([^{}]+)\{([^{}]*)\}/gu)].filter(([, selectors]) => selectors.includes(".mb-inline-name"));
    const outlines = boxRules.flatMap(([, , body]) => body.split(";").map((line) => line.split(":")[0].trim()).filter((name) => /^(outline|border)/u.test(name)));
    expect([field.includes("v-field--variant-outlined"), boxRules.length > 0, outlines]).toEqual([true, true, []]);
  });

  it("keeps the new name, trimmed, on Enter", async () => {
    expect((await renamed("  Bathrooms ", ["Enter"])).commands).toEqual([{ name: "renameSection", args: { sectionId: "s1", name: "Bathrooms" } }]);
  });

  it("keeps the old name on Escape, or with the name left empty", async () => {
    const escaped = await renamed("Bathrooms", ["Escape"]);
    const emptied = await renamed("   ", ["Enter"]);
    expect([escaped.commands, emptied.commands, escaped.html.includes("aria-label=\"Section name\"")]).toEqual([[], [], false]);
  });
});
