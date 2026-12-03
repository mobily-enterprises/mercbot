import { computed, createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MercbotMemberCard from "../../src/components/mercbot/MercbotMemberCard.vue";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { pageAccess } from "../../src/components/mercbot/useBotLibrary.js";
import { canSwitchRoutine, routineMenuItems, useBotRoutines } from "../../src/components/mercbot/useBotRoutines.js";
import { theme } from "../../src/theme/index.js";

// A member's card (D3, plan 4.2): the card of a person and of a bot, with a bot's sections as they are now: no sharing,
// notebook, rooms or groups; its files by chat; from its direct chat, that chat's computer, which it leads, or beside
// another chat which of the chats you share it leads (D-197); its
// routines by chat. The routes are a stand-in that records each call and answers what the server would; the parts other
// screens own are stand-ins that show what they were given.
const calls = vi.hoisted(() => []);
const answers = vi.hoisted(() => ({ byUrl: new Map() }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      calls.push([options.method || "GET", url]);
      const answer = answers.byUrl.get(`${options.method || "GET"} ${url}`);
      if (answer instanceof Error) throw answer;
      return answer ?? {};
    }
  })
}));
// A part another screen owns, shown as a <div> naming it and the props it was given, each as JSON.
const stub = vi.hoisted(() => (vue, name, props = []) => ({
  default: vue.defineComponent({
    name,
    props,
    setup: (given) => () => vue.h("div", {
      "data-stub": name,
      ...Object.fromEntries(props.map((key) => [`data-${key.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)}`, JSON.stringify(given[key] ?? null)]))
    })
  })
}));
// The home's list of people blocked (D-227) is its own read, once a home, tested with its owner (blockedMessages.vitest.js):
// here nobody is blocked, so a card's own reads are what's counted.
vi.mock("../../src/components/mercbot/useBlocks.js", async () => {
  const { computed } = await import("vue");
  return { useBlocks: () => ({ blocked: computed(() => new Set()), isBlocked: () => false, block: async () => {}, unblock: async () => {} }) };
});
// Links on the open home's surface.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("../../src/components/files/FileBrowser.vue", async () => stub(await import("vue"), "FileBrowser", ["botId", "chat"]));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", async () => stub(await import("vue"), "MercbotChatComputers", ["chat", "me", "homeName"]));
vi.mock("../../src/components/apps/MercbotAppsSection.vue", async () => stub(await import("vue"), "MercbotAppsSection", ["bot"]));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", async () => stub(await import("vue"), "MercbotViewViewer"));
vi.mock("../../src/components/mercbot/MercbotChangeTemplateDialog.vue", async () => stub(await import("vue"), "MercbotChangeTemplateDialog"));
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", async () => stub(await import("vue"), "MercbotFileViewer"));
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", async () => stub(await import("vue"), "MercbotPageShare"));

/** A component's HTML, rendered with the app's Vuetify, its apostrophes and quotes as written, without scoped styles' marks. */
async function rendered(component, props) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  // The router's link, as a plain link to where it goes.
  app.component("RouterLink", { props: { to: { type: [String, Object], default: "" } }, setup: (given, { slots }) => () => h("a", { href: given.to }, slots.default?.()) });
  return (await renderToString(app)).replaceAll("&#39;", "'").replaceAll("&quot;", "\"").replace(/ data-v-[0-9a-f]+/gu, "");
}
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

const anna = { id: "1", name: "Anna Rossi", role: "owner", roleLabel: "Owner" };
const ben = { id: "2", name: "Ben Rossi", role: "member", roleLabel: "Member" };
const bot = (id, name, extra = {}) => ({
  id, name, color: "#1E86FC", shape: "cloud", isMain: false, isBuilder: false, madeBy: "1", madeByName: "Anna Rossi",
  template: { tag: "meals", source: "library", description: "plans our meals" }, hasAdditions: false, additionsLine: "",
  archivedAt: null, archivedBy: null, canArchive: true, ...extra
});
const chef = bot("7", "Chef");
const shopper = bot("8", "Shopper", { madeBy: "2", madeByName: "Ben Rossi", template: { tag: "shop", source: "library", description: "does the shopping" } });
const pulse = bot("9", "Pulse", { archivedAt: "2026-11-20T10:00:00.000Z", archivedBy: "Anna Rossi" });
const chatRow = (id, title, people, bots, extra = {}) => ({
  id, kind: "public", title, everyone: false, directBotId: null, archivedAt: null, lastActivityAt: `2026-11-2${id.length}T10:00:00Z`,
  people: people.map((person) => ({ userId: person.id, name: person.name })),
  bots: bots.map((entry) => ({ chatBotId: `cb${entry.id}`, botId: entry.id, name: entry.name, color: entry.color, shape: entry.shape, archived: false })),
  ...extra
});
const kitchen = chatRow("55", "Kitchen reno", [ben, anna], [chef]);
const party = chatRow("56", "Saturday party", [ben, anna], [shopper], { kind: "private" });
const direct = chatRow("57", null, [ben], [chef], { directBotId: "7" });

beforeEach(() => {
  calls.length = 0;
  answers.byUrl = new Map();
  setCurrentHome("casa");
  shellPreferences.language = "en-GB";
  shellPreferences.detailsTab = "details";
});

describe("a person's card", () => {
  const card = (person, props = {}) =>
    rendered(MercbotMemberCard, { member: { kind: "person", person }, chats: [kitchen, party, direct], me: "2", homeName: "Casa", allBots: [chef, shopper], ...props });

  it("has their face, name and role, [Message], and the chats you share, and reads nothing of a bot's", async () => {
    const html = await card(anna);
    await settled();
    expect(html).toContain(">AR</span>");
    expect(html).toContain("Anna Rossi");
    expect(html).toContain("Owner");
    expect(html).toContain("aria-label=\"Message Anna Rossi\"");
    expect(html).toContain("Chats you share");
    expect(html).toContain("aria-label=\"Kitchen reno, Public\"");
    expect(html).toContain("aria-label=\"Saturday party, Private\"");
    expect(html, "a direct chat she isn't in").not.toContain("aria-label=\"Chef, Public\"");
    expect(html).not.toContain("role=\"tablist\"");
    expect(calls).toEqual([]);
  });

  it("leaves out the chats you've hidden or archived until you ask for them", async () => {
    const hiddenRoom = chatRow("58", "Old plans", [ben, anna], [], { hidden: true });
    const archivedRoom = chatRow("59", "Last year", [ben, anna], [], { archivedAt: "2026-01-01T00:00:00Z" });
    const html = await card(anna, { chats: [kitchen, party, direct, hiddenRoom, archivedRoom] });
    expect(html).toContain("aria-label=\"Kitchen reno, Public\"");
    expect(html, "a hidden chat").not.toContain("Old plans");
    expect(html, "an archived chat").not.toContain("Last year");
    expect(html).toContain("Show hidden and archived");
  });

  // The card as it is once "Show hidden and archived" (then "Show more", each a press of the button it shows) was
  // pressed `presses` times, each read answered before the next press.
  async function pressed(person, presses, props = {}) {
    const app = createSSRApp({
      render: () => h(MercbotMemberCard, { member: { kind: "person", person }, chats: [kitchen, party, direct], me: "2", homeName: "Casa", ...props })
    });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotMemberCard) return;
        for (let press = 0; press < presses; press += 1) await this.$.setupState.showTuckedAway();
      }
    });
    return (await renderToString(app)).replaceAll("&#39;", "'").replaceAll("&quot;", "\"").replace(/ data-v-[0-9a-f]+/gu, "");
  }
  const sharedLabels = (html) => [...html.matchAll(/class="mb-card__chat" aria-label="([^"]*)"/gu)].map(([, label]) => label);

  it("reads only the hidden and archived chats you share, a page at a time, below the others, with Show more while there are more", async () => {
    const oldPlans = chatRow("58", "Old plans", [ben, anna], [], { place: { hidden: true } });
    const lastYear = chatRow("59", "Last year", [ben, anna], [], { archivedAt: "2026-01-01T00:00:00Z" });
    const longAgo = chatRow("50", "Long ago", [ben, anna], [], { archivedAt: "2025-01-01T00:00:00Z" });
    answers.byUrl.set("GET /api/w/casa/chats/shared?withPerson=1", { chats: [lastYear, oldPlans], next: "58" });
    answers.byUrl.set("GET /api/w/casa/chats/shared?withPerson=1&after=58", { chats: [longAgo], next: null });

    const first = await pressed(anna, 1);
    expect(calls, "only the chats shared with her, never the whole list").toEqual([["GET", "/api/w/casa/chats/shared?withPerson=1"]]);
    expect(sharedLabels(first)).toEqual(["Kitchen reno, Public", "Saturday party, Private", "Last year, Public", "Old plans, Public"]);
    expect(first).toContain("Show more");
    expect(first).not.toContain("Show hidden and archived");

    calls.length = 0;
    const both = await pressed(anna, 2);
    expect(calls).toEqual([["GET", "/api/w/casa/chats/shared?withPerson=1"], ["GET", "/api/w/casa/chats/shared?withPerson=1&after=58"]]);
    expect(sharedLabels(both)).toEqual(["Kitchen reno, Public", "Saturday party, Private", "Last year, Public", "Old plans, Public", "Long ago, Public"]);
    expect(both, "the last page").not.toContain("Show more");
  });

  it("says so when there are no hidden or archived chats to show, and reads them once however quickly it's pressed", async () => {
    answers.byUrl.set("GET /api/w/casa/chats/shared?withPerson=1", { chats: [], next: null });
    const none = await pressed(anna, 1);
    expect(sharedLabels(none)).toEqual(["Kitchen reno, Public", "Saturday party, Private"]);
    expect(none).toContain("No hidden or archived chats with Anna Rossi.");
    expect(none).not.toContain("Show hidden and archived");

    calls.length = 0;
    const app = createSSRApp({ render: () => h(MercbotMemberCard, { member: { kind: "person", person: anna }, chats: [kitchen], me: "2", homeName: "Casa" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotMemberCard) return;
        await Promise.all([this.$.setupState.showTuckedAway(), this.$.setupState.showTuckedAway()]);
      }
    });
    await renderToString(app);
    expect(calls, "a second press while the first reads sends nothing").toEqual([["GET", "/api/w/casa/chats/shared?withPerson=1"]]);
  });

  it("asks for a bot's by the bot, and its Computer tab lists them too", async () => {
    shellPreferences.detailsTab = "computer";
    const oldPlans = chatRow("58", "Old plans", [ben], [chef], { place: { hidden: true } });
    answers.byUrl.set("GET /api/w/casa/chats/shared?withBot=7", { chats: [oldPlans], next: null });
    const app = createSSRApp({ render: () => h(MercbotMemberCard, { member: { kind: "bot", bot: chef }, chats: [kitchen], me: "2", allBots: [chef] }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({ serverPrefetch() { return this.$.type === MercbotMemberCard ? this.$.setupState.showTuckedAway() : undefined; } });
    const html = await renderToString(app);
    expect(calls.filter(([, url]) => url.includes("/chats"))).toEqual([["GET", "/api/w/casa/chats/shared?withBot=7"]]);
    expect(html).toContain("aria-label=\"Old plans, Public\"");
    expect(html).toContain("aria-label=\"Open Old plans\"");
    expect(html).not.toContain("Show more");
    expect(html).not.toContain("Show hidden and archived");
  });

  it("is yours without [Message] or chats to share, with how the home sees you and where to change it", async () => {
    const html = await card(ben);
    expect(html).toContain("Ben Rossi<span class=\"mb-card__you\"> (you)</span>");
    expect(html).not.toContain("aria-label=\"Message");
    expect(html).not.toContain("Chats you share");
    expect(html).toContain("Your account");
    expect(html).toContain("Everyone in Casa sees you by this name and picture, with your role.");
    expect(html).toContain("Change your name, picture and settings");
    expect((await card(anna))).not.toContain("Your account");
  });
});

describe("a bot's card", () => {
  const card = (props = {}) =>
    rendered(MercbotMemberCard, { member: { kind: "bot", bot: chef }, chats: [kitchen, party, direct], me: "2", homeName: "Casa", allBots: [chef, shopper], ...props });
  const FORMER = ["Who sees what", "notebook", "Conversations", "Members", "You only", "Just me", "Everyone using", "group"];

  it("has its face, name, template, maker, [Message], the chats you share and its four sections, and none of the old ones", async () => {
    const html = await card();
    expect(html).toContain("aria-label=\"Rename Chef\"");
    expect(html).toContain("Bot · made by Anna Rossi");
    expect(html).toContain("aria-label=\"Message Chef\"");
    expect(html).toContain("aria-label=\"Kitchen reno, Public\"");
    expect(html).toContain("aria-label=\"Chef, Public\"");
    expect(html, "a chat without Chef").not.toContain("Saturday party");
    // Vuetify's tabs (v-tab), each a button whose words are its content.
    expect([...html.replace(/<!--[\s\S]*?-->/gu, "").matchAll(/role="tab"[\s\S]*?class="v-btn__content"[^>]*>\s*([^<]+?)\s*</gu)].map((match) => match[1])).toEqual(["Details", "Files", "Library", "Computer"]);
    expect(html).toContain("Archive Chef");
    expect(html).toContain("data-stub=\"MercbotAppsSection\"");
    // The card's words and names, not its markup's class names (Vuetify's tabs are a v-slide-group).
    const words = html.replace(/\sclass="[^"]*"/gu, "");
    for (const word of FORMER) expect(words, word).not.toContain(word);
  });

  it("reads its routines in every chat beside another chat, and this chat's from a chat", async () => {
    await card();
    await settled();
    expect(calls.filter(([, url]) => url.includes("/routines"))).toEqual([["GET", "/api/w/casa/bots/7/routines"]]);
    calls.length = 0;
    await card({ chat: kitchen });
    await settled();
    expect(calls.filter(([, url]) => url.includes("/routines"))).toEqual([["GET", "/api/w/casa/chats/55/routines?bot=7"]]);
  });

  it("has no [Message] in its own direct chat, or once it has left", async () => {
    expect(await card({ chat: direct })).not.toContain("aria-label=\"Message Chef\"");
    // Today is in the year it left, so the day it left is said without its year.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T10:00:00.000Z"));
    const left = await card({ member: { kind: "bot", bot: pulse }, allBots: [pulse] });
    expect(left).not.toContain("aria-label=\"Message Pulse\"");
    expect(left).toContain("Bot · left 20 Nov");
    expect(left).toContain("Resume Pulse");
  });

  it("shows the bot as the team has it now", async () => {
    expect(await card({ allBots: [{ ...chef, name: "Chef Anna" }] })).toContain("aria-label=\"Rename Chef Anna\"");
  });

  it("lets only its maker and the home's owners and admins rename it", async () => {
    const html = await card({ member: { kind: "bot", bot: { ...chef, canArchive: false } }, allBots: [] });
    expect(html).not.toContain("Rename Chef");
    expect(html).toMatch(/<h2 class="mb-card__name"[^>]*>Chef/u);
    expect(await card({ member: { kind: "bot", bot: { ...chef, canArchive: false } }, allBots: [], manages: true })).toContain("Rename Chef");
  });

  it("opens the file browser at its own files, with the chat it's opened from (no link to Home files: the browser lists it)", async () => {
    shellPreferences.detailsTab = "files";
    const team = await card();
    expect(team).toContain("data-chat=\"null\"");
    expect(team).toContain("data-bot-id=\"\"7\"\"");
    expect(team).not.toContain("Home files →");
    const inChat = await card({ chat: kitchen });
    expect(inChat).toMatch(/data-chat="\{"id":"55"/u);
    expect(inChat).toContain("data-bot-id=\"\"7\"\"");
  });

  it("says beside another chat that each chat has one computer its leader uses, with the chats to open, marking those it leads", async () => {
    shellPreferences.detailsTab = "computer";
    const team = await card({ chats: [{ ...kitchen, leaderBotId: "8" }, party, { ...direct, leaderBotId: "7" }] });
    expect(team).toContain("Each chat has one computer, which the bot that leads it uses. Open one from that chat's details.");
    expect([...team.matchAll(/mb-card__kind[^>]*>([^<]*(?:<!--[^>]*-->[^<]*)*)</gu)].map(([, kind]) => kind.replace(/<!--[^>]*-->/gu, "")))
      .toEqual([" · Public", " · Public · Chef leads it"]);
    expect(team).toContain("aria-label=\"Open Kitchen reno\"");
    expect(team).toContain("aria-label=\"Open Chef\"");
    expect(team).not.toContain("data-stub=\"MercbotChatComputers\"");
  });

  it("from its direct chat, which it leads, says so and shows the chat's computer", async () => {
    shellPreferences.detailsTab = "computer";
    const inChat = await card({ chat: { ...direct, leaderBotId: "7" } });
    expect(inChat).toContain("Chef leads this chat and uses its computer.");
    expect(inChat).toContain("data-stub=\"MercbotChatComputers\"");
    expect(inChat).toMatch(/data-chat="\{"id":"57"/u);
    expect(inChat).toContain("data-home-name=\"\"Casa\"\"");
    expect(inChat).not.toContain("Each chat has one computer");
  });
});

describe("a bot's routines on its card", () => {
  const routine = (id, extra = {}) => ({ id, name: `Routine ${id}`, schedule: "Every Monday", enabled: true, botId: "7", chatId: "55", chatTitle: "Kitchen reno", madeBy: "1", canResume: false, ...extra });

  it("can be paused and deleted by anyone in its chat, and resumed only by its maker", () => {
    expect(canSwitchRoutine(routine("1"))).toBe(true);
    expect(canSwitchRoutine(routine("1", { enabled: false }))).toBe(false);
    expect(canSwitchRoutine(routine("1", { enabled: false, canResume: true }))).toBe(true);
    // Deleting is anyone's who can open the routine's chat (B's chatRoutines.js); resuming only its maker's.
    const titles = (entry) => routineMenuItems(entry, { toggle() {}, edit() {}, remove() {} }).filter((item) => item.title).map((item) => item.title);
    expect(titles(routine("1")), "someone else's").toEqual(["Pause", "Delete"]);
    expect(titles(routine("1", { enabled: false }))).toEqual(["Delete"]);
    expect(titles(routine("1", { enabled: false, canResume: true, madeBy: "2" })), "their own").toEqual(["Resume", "Edit", "Delete"]);
    expect(titles(routine("1", { canResume: true, madeBy: "2" }))).toEqual(["Pause", "Edit", "Delete"]);
  });

  // In a chat the server answers only the bot's routines there (?bot=, chatRoutines.integration.test.js), never the
  // chat's every routine for the page to filter.
  it("are the bot's in every chat beside another chat, and only this bot's in a chat", async () => {
    answers.byUrl.set("GET /api/w/casa/bots/7/routines", { routines: [routine("1"), routine("2", { chatId: "56", chatTitle: "Saturday party" })] });
    answers.byUrl.set("GET /api/w/casa/chats/55/routines?bot=7", { routines: [routine("1")] });
    const failures = [];
    const options = (chat) => ({ bot: () => chef, chat: () => chat, tab: computed(() => "details"), onEdit: () => {}, onFailure: (error) => failures.push(error), onNotify: () => {} });
    const onTeam = useBotRoutines(options(null));
    const inChat = useBotRoutines(options(kitchen));
    await settled();
    expect(onTeam.routines.value.map((entry) => entry.chatTitle)).toEqual(["Kitchen reno", "Saturday party"]);
    expect(calls.filter(([, url]) => url.includes("/routines"))).toEqual([["GET", "/api/w/casa/bots/7/routines"], ["GET", "/api/w/casa/chats/55/routines?bot=7"]]);
    expect(inChat.routines.value.map((entry) => entry.id)).toEqual(["1"]);
    expect(failures).toEqual([]);
  });
});

describe("who can open a page in a bot's Library", () => {
  it("is everyone who can open its chat for a chat's page, and everyone in the home for the bot's or the home's", () => {
    expect(pageAccess("/files/chat/menu.html", { chatName: "Kitchen reno", homeName: "Casa" })).toMatchObject({
      title: "Everyone who can open “Kitchen reno”", text: "Everyone who can open “Kitchen reno” can open it.", onlyYou: false
    });
    expect(pageAccess("/files/chat/menu.md", { homeName: "Casa" }).title).toBe("Everyone who can open its chat");
    expect(pageAccess("/files/bot/menu.html", { chatName: "Kitchen reno", homeName: "Casa" }).title).toBe("Everyone in Casa");
    expect(pageAccess("/files/shared/menu.md", { homeName: "Casa" })).toMatchObject({ title: "Everyone in Casa", onlyYou: false });
  });
});

afterEach(() => {
  shellPreferences.detailsTab = "details";
  vi.useRealTimers();
});
