import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { nextTurn } from "./settle.js";
import { rendered, textOf } from "./ssrRendered.js";
import { rule, stylesOf } from "./componentStyles.js";
import { menusIn } from "./menuPattern.js";

// Chat details (plan 4.4): the chat's name, whether it's Public or Private and what that means, its people (you among
// them, marked) and its bots; who may take whom out (its maker and the home's owners and admins, never themselves, and
// no person out of the everyone chat); the bot that leads it (D-197) first, and Make leader on its other bots; Leave,
// Archive, Unarchive and Delete chat as each is theirs; and its tabs, Chat, Files and Computer; its recurring tasks (its
// routines, each the shared row), each with Delete where the server says it may be deleted (`canDelete`: its maker and
// the home's owners and admins), and Resume and Edit for its maker. The
// routines are a stand-in that answers what the server would; the parts other screens own (the chat's files and its
// computer) are stand-ins that show the chat row they were given, or that they were given something else. Menus are
// drawn in place, open.
// The chat's routines, as the server lists them.
const routines = vi.hoisted(() => ({ listed: [] }));
// `listed` an Error: the list fails with it.
// `listed` a function: the list is what it answers for the chat asked about, when it answers.
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { routinesIn: async (chatId) => {
  if (typeof routines.listed === "function") return routines.listed(chatId);
  if (routines.listed instanceof Error) throw routines.listed;
  return { routines: routines.listed };
} } }));
const stub = vi.hoisted(() => (vue, name) => ({
  default: vue.defineComponent({
    name,
    inheritAttrs: false,
    props: ["chat"],
    setup: (given) => () => vue.h("div", {
      "data-stub": name,
      "data-chat": given.chat?.id ?? `not a row: ${given.chat}`
    })
  })
}));
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
vi.mock("../../src/components/files/FileBrowser.vue", async () => stub(await import("vue"), "FileBrowser"));
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", async () => stub(await import("vue"), "MercbotChatComputers"));

const { default: MercbotChatDetails } = await import("../../src/components/mercbot/MercbotChatDetails.vue");

/**
 * Chat details' HTML, rendered with the app's Vuetify, its apostrophes as written, without scoped styles' marks. A
 * server renders it once, as it starts; with `afterReads`, once the routines it asked for as it started have come.
 */
async function details(props, { afterReads = false } = {}) {
  const app = createSSRApp({ render: () => h(MercbotChatDetails, { me: "2", homeName: "Rossi family", ...props }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  if (afterReads) app.mixin({ serverPrefetch() { return this.$.type === MercbotChatDetails ? nextTurn() : undefined; } });
  return (await renderToString(app)).replaceAll("&#39;", "'").replaceAll("&quot;", "\"").replace(/ data-v-[0-9a-f]+/gu, "");
}
/** Each button, in order: its words, its aria-label and its role. */
const buttons = (html) => [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/gu)].map(([, attributes, inside]) => ({
  text: textOf(inside),
  label: /aria-label="([^"]*)"/u.exec(attributes)?.[1] ?? null,
  role: /role="([^"]*)"/u.exec(attributes)?.[1] ?? null
}));
/** What's inside one of its sections, by its label. */
const section = (html, label) => {
  const start = html.indexOf(`aria-label="${label}">`);
  return start === -1 ? "" : html.slice(start + `aria-label="${label}">`.length, html.indexOf("</section>", start));
};
const membersIn = (html, label) => [...section(html, label).matchAll(/mb-chat-details__member-name">([\s\S]*?)<\/span>/gu)].map(([, name]) => textOf(name));
const takeOuts = (html) => buttons(html).map((entry) => entry.label).filter((label) => label?.startsWith("Take "));
const makeLeaders = (html) => buttons(html).map((entry) => entry.label).filter((label) => label?.startsWith("Make "));
/** A switch (MercbotSwitch, role="switch") in some HTML: its label, whether it's on and whether it's held. */
const switchIn = (html, label = "[^\"]*") => {
  const element = new RegExp(`<button[^>]*role="switch"[^>]*aria-label="${label}"[^>]*>`, "u").exec(html)?.[0] ?? "";
  return { label: /aria-label="([^"]*)"/u.exec(element)?.[1], on: /aria-checked="true"/u.test(element), held: /aria-disabled="true"/u.test(element) };
};
/** Each recurring task's row: its words, its switch (its label, and ", held" while it can't be switched) and its menu's items. */
const routineRows = (html) => [...section(html, "Recurring tasks").matchAll(/<li class="mb-set-row mb-tasks__row"[^>]*>([\s\S]*?)<\/li>/gu)].map(([, row]) => {
  const toggle = switchIn(row);
  return {
    words: textOf(/^([\s\S]*?)<span class="mb-tasks__side"/u.exec(row)?.[1] ?? ""),
    toggle: `${toggle.label}${toggle.held ? ", held" : ""}`,
    menu: menusIn(row)[0]?.items.map(([, words]) => words)
  };
});
/** What can be done to the chat itself: Leave room, Archive, Unarchive, Delete room (Delete chat for a direct chat). */
const actions = (html) => buttons(section(html, "This chat")).map((entry) => entry.text);

const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const CARA = { userId: "3", name: "Cara Bianchi" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const SHOPPER = { chatBotId: "80", botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archived: false };
const ADA = { chatBotId: "90", botId: "9", name: "Ada", color: "#1E86FC", shape: "cloud", archived: true };
const chatOf = (extra) => ({
  id: "9", kind: "public", title: "Kitchen reno", everyone: false, directBotId: null, archivedAt: null, visiting: false, madeBy: "1",
  people: [ANNA, BEN, CARA], bots: [CHEF], ...extra
});
const KITCHEN = chatOf({});
const EVERYONE = chatOf({ id: "1", title: "Rossi family", everyone: true, madeBy: null });
const DIRECT = chatOf({ id: "12", title: null, directBotId: "7", madeBy: "2", people: [BEN] });

beforeEach(() => {
  shellPreferences.detailsTab = "details";
  routines.listed = [];
});

describe("Chat details", () => {
  /** The words of the chat's title, its kind and what that kind means, in its HTML. */
  const heading = (html) => [/<h2 class="mb-chat-details__title">([\s\S]*?)<\/h2>/u, /<p class="mb-chat-details__kind">([\s\S]*?)<\/p>/u, /<p class="mb-chat-details__means">([\s\S]*?)<\/p>/u]
    .map((pattern) => textOf(pattern.exec(html)?.[1]));

  it("names the chat by its title, or by its people and bots when it has none", async () => {
    expect(heading(await details({ chat: KITCHEN }))[0]).toBe("Kitchen reno");
    expect(heading(await details({ chat: chatOf({ kind: "private", title: null, people: [ANNA, BEN] }) }))[0]).toBe("Anna and Chef");
  });

  it("says whether it's Public or Private and what that means", async () => {
    expect(heading(await details({ chat: KITCHEN })).slice(1)).toEqual([
      "Public",
      "Everyone in Rossi family can open it, and its bots remember what's said here in their other chats."
    ]);
    expect(heading(await details({ chat: chatOf({ kind: "private", title: null, people: [ANNA, BEN] }) })).slice(1)).toEqual([
      "Private",
      "Only its members can open it, and its bots bring it up only in chats where everyone is also in this room."
    ]);
  });

  it("lists its people, you first, marked as you", async () => {
    expect(membersIn(await details({ chat: KITCHEN }), "People")).toEqual(["Ben Rossi (you)", "Anna Rossi", "Cara Bianchi"]);
  });

  it("lists its bots, one asleep marked so", async () => {
    // With the switch off and no reply of Chef's in the page's messages, Chef is asleep (D-174).
    expect(membersIn(await details({ chat: KITCHEN }), "Bots")).toEqual(["Chef · asleep"]);
  });

  it("lists the bot that leads it first, marked as leading it", async () => {
    const html = await details({ chat: chatOf({ botsJoinIn: true, bots: [CHEF, SHOPPER], leaderBotId: "8" }) });
    expect(membersIn(html, "Bots")).toEqual(["Shopper · leads this chat", "Chef"]);
  });

  it("offers Make leader on each other bot in use to whoever may invite bots to it", async () => {
    const team = chatOf({ botsJoinIn: true, bots: [CHEF, SHOPPER, ADA], leaderBotId: "8" });
    expect(makeLeaders(await details({ chat: team, me: "2" })), "a public room, not its maker").toEqual(["Make Chef leader"]);
    expect(makeLeaders(await details({ chat: { ...team, kind: "private" }, me: "2" })), "a private room they're in").toEqual(["Make Chef leader"]);
  });

  it("offers Make leader to no one who may not invite bots, nor in an archived chat", async () => {
    const team = chatOf({ botsJoinIn: true, bots: [CHEF, SHOPPER], leaderBotId: "8" });
    expect(makeLeaders(await details({ chat: { ...team, kind: "private", visiting: true }, me: "2" })), "a private room they aren't in").toEqual([]);
    expect(makeLeaders(await details({ chat: { ...team, archivedAt: "2026-11-21T10:00:00.000Z" }, me: "1" })), "an archived room").toEqual([]);
  });

  it("lets the chat's maker take the others out of it, never themselves", async () => {
    expect(takeOuts(await details({ chat: KITCHEN, me: "1" }))).toEqual([
      "Take Ben Rossi out of this chat",
      "Take Cara Bianchi out of this chat",
      "Take Chef out of this chat"
    ]);
  });

  it("lets the home's owners and admins take people out too, and no one else", async () => {
    expect(takeOuts(await details({ chat: KITCHEN, me: "2", manages: true }))).toEqual([
      "Take Anna Rossi out of this chat",
      "Take Cara Bianchi out of this chat",
      "Take Chef out of this chat"
    ]);
    expect(takeOuts(await details({ chat: KITCHEN, me: "2" })), "no one else: only the bot, which anyone may take out").toEqual(["Take Chef out of this chat"]);
  });

  it("lets anyone take a bot out of a public room, and anyone in a private room take one out of it", async () => {
    expect(takeOuts(await details({ chat: KITCHEN, me: "2" })), "a public room, not its maker").toEqual(["Take Chef out of this chat"]);
    expect(takeOuts(await details({ chat: { ...KITCHEN, visiting: true, people: [ANNA, CARA] }, me: "2" })), "a public room they aren't in yet")
      .toEqual(["Take Chef out of this chat"]);
    expect(takeOuts(await details({ chat: { ...KITCHEN, kind: "private" }, me: "2" })), "a private room they're in").toEqual(["Take Chef out of this chat"]);
  });

  it("takes no one out of the everyone chat, whoever is looking", async () => {
    expect(takeOuts(await details({ chat: EVERYONE, me: "1", manages: true })), "its bot only").toEqual(["Take Chef out of this chat"]);
  });

  it("offers Leave room in a room you're in, named as its header's Leave room is, but not in the everyone chat or in a direct chat", async () => {
    expect(actions(await details({ chat: KITCHEN }))).toEqual(["Leave room"]);
    expect(actions(await details({ chat: EVERYONE }))).toEqual([]);
    expect(actions(await details({ chat: DIRECT })), "its maker: no Archive for a direct chat").toEqual(["Delete chat"]);
  });

  it("says everyone in the home is in the everyone chat, which no one archives or deletes", async () => {
    const html = await details({ chat: EVERYONE, me: "1", manages: true });
    expect(textOf(section(html, "This chat"))).toBe("Everyone in Rossi family is in this chat, for as long as they're in the home.");
    expect(actions(html)).toEqual([]);
  });

  it("offers Archive and Delete room to the room's maker and the home's owners and admins only", async () => {
    expect(actions(await details({ chat: KITCHEN, me: "1" }))).toEqual(["Leave room", "Archive", "Delete room"]);
    expect(actions(await details({ chat: KITCHEN, me: "2", manages: true }))).toEqual(["Leave room", "Archive", "Delete room"]);
    expect(actions(await details({ chat: KITCHEN, me: "2" }))).toEqual(["Leave room"]);
  });

  it("offers Hide from sidebar in place of Archive on a private chat, to anyone in it (plan 5.1)", async () => {
    const secret = chatOf({ kind: "private" });
    expect(actions(await details({ chat: secret, me: "1" }))).toEqual(["Leave room", "Hide from sidebar", "Delete room"]);
    expect(actions(await details({ chat: secret, me: "2" }))).toEqual(["Leave room", "Hide from sidebar"]);
    expect(actions(await details({ chat: { ...secret, hidden: true }, me: "2" }))).toEqual(["Leave room"]);
  });

  it("offers them Unarchive in place of Archive on an archived chat", async () => {
    const archived = chatOf({ archivedAt: "2026-11-21T10:00:00.000Z" });
    expect(actions(await details({ chat: archived, me: "1" }))).toEqual(["Leave room", "Unarchive", "Delete room"]);
    expect(actions(await details({ chat: archived, me: "2" }))).toEqual(["Leave room"]);
  });

  it("lists the recurring tasks that run in it, with Delete only where the server says it may be deleted, and Resume and Edit only for its maker", async () => {
    const routine = (id, name, extra) => ({ id, name, botId: "7", schedule: "Every Monday at 09:00", enabled: true, madeBy: "1", canResume: false, canDelete: false, ...extra });
    routines.listed = [
      routine("r1", "Weekly shop", {}),
      routine("r2", "Meal plan", { enabled: false, canDelete: true }),
      routine("r3", "Bin day", { enabled: false, madeBy: "2", canResume: true, canDelete: true })
    ];
    expect(routineRows(await details({ chat: KITCHEN, me: "2" }, { afterReads: true }))).toEqual([
      { words: "Weekly shop Routine Chef Every Monday at 09:00", toggle: "Pause “Weekly shop”", menu: ["Pause"] },
      { words: "Meal plan Routine Paused Chef Every Monday at 09:00", toggle: "Resume “Meal plan”, held", menu: ["Delete"] },
      { words: "Bin day Routine Paused Chef Every Monday at 09:00", toggle: "Resume “Bin day”", menu: ["Resume", "Edit", "Delete"] }
    ]);
  });

  it("shows a routine waiting with no bot as waiting for one, held paused, and says who runs routines here (D-197)", async () => {
    routines.listed = [{ id: "r4", name: "Bin day", botId: null, chatTitle: "Kitchen reno", waitingForBot: true, schedule: "Every Monday", enabled: false, madeBy: "2", canResume: false, canDelete: true }];
    expect(routineRows(await details({ chat: chatOf({ bots: [] }), me: "2" }, { afterReads: true }))).toEqual([
      { words: "Bin day Routine Paused Every Monday Waiting for a bot to join Kitchen reno: add one there and it takes this over", toggle: "Resume “Bin day”, held", menu: ["Delete"] }
    ]);
    routines.listed = [];
    const empty = (html) => html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").replaceAll("&#39;", "'");
    const led = textOf(section(await details({ chat: chatOf({ leaderBotId: "7" }), me: "2" }, { afterReads: true }), "Recurring tasks"));
    expect(led).toBe("Recurring tasks No routines run in this chat. Ask Chef to do something on a schedule: it runs this chat's routines.");
    expect(empty(await details({ chat: chatOf({ bots: [] }), me: "2" }, { afterReads: true }))).toContain("No routines run in this chat. A bot that joins it can run some.");
  });

  it("holds its routines' place with a skeleton of their rows while they load, never a bare word", async () => {
    const routinesPart = section(await details({ chat: KITCHEN, me: "2" }), "Recurring tasks");
    expect(routinesPart).toContain("v-skeleton-loader");
    expect(textOf(routinesPart)).toBe("Recurring tasks");
  });

  it("says its routines didn't load in an alert in their place, with Try again, never that none run", async () => {
    routines.listed = Object.assign(new Error("down"), { status: 503 });
    const routinesPart = section(await details({ chat: chatOf({ leaderBotId: "7" }), me: "2", onFailure: () => {} }, { afterReads: true }), "Recurring tasks");
    expect(routinesPart).toMatch(/<div class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal[^"]*"[^>]*role="alert"/u);
    expect(textOf(routinesPart)).toBe("Recurring tasks Recurring tasks didn't load. Try again");
  });

  it("shows the routines of the chat open now when an earlier chat's answer comes after it", async () => {
    const answers = {};
    routines.listed = (chatId) => new Promise((resolve) => { answers[chatId] = resolve; });
    const chat = reactive({ ...KITCHEN });
    const { html } = await rendered(MercbotChatDetails, { chat, me: "2" }, async (setup) => {
      // The page moves to Garden while Kitchen reno's routines are on their way, and reads Garden's, as its watch does.
      Object.assign(chat, chatOf({ id: "10", title: "Garden" }));
      setup.loadRoutines();
      answers["10"]({ routines: [{ id: "g1", name: "Water the beds", botId: "7", schedule: "Every day at 07:00", enabled: true, madeBy: "1", canResume: false, canDelete: true }] });
      await nextTurn();
      answers["9"]({ routines: [{ id: "k1", name: "Weekly shop", botId: "7", schedule: "Every Monday at 09:00", enabled: true, madeBy: "1", canResume: false }] });
      await nextTurn();
    });
    expect(routineRows(html)).toEqual([
      { words: "Water the beds Routine Chef Every day at 07:00", toggle: "Pause “Water the beds”", menu: ["Pause", "Delete"] }
    ]);
  });

  it("has the tabs Chat, Files and Computer, and opens the one kept on this device, given the chat's row", async () => {
    const shown = {};
    for (const tab of ["details", "files", "computer"]) {
      shellPreferences.detailsTab = tab;
      const html = await details({ chat: KITCHEN });
      expect(buttons(html).filter((entry) => entry.role === "tab").map((entry) => entry.text), tab).toEqual(["Chat", "Files", "Computer"]);
      shown[tab] = [
        ...(section(html, "People") ? ["People"] : []),
        ...[...html.matchAll(/data-stub="([^"]*)" data-chat="([^"]*)"/gu)].map(([, name, chat]) => `${name} of chat ${chat}`)
      ];
    }
    expect(shown).toEqual({ details: ["People"], files: ["FileBrowser of chat 9"], computer: ["MercbotChatComputers of chat 9"] });
  });

  it("shows whether its bots join in when useful, a switch for its maker and the home's owners and admins only (D-115)", async () => {
    /** The switch under Bots: its words, whether it's on, and whether it's held. */
    const joinIn = (html) => {
      const bots = section(html, "Bots");
      const row = bots.includes('class="mb-chat-details__setting"') ? bots.slice(bots.indexOf('class="mb-chat-details__setting"')) : "";
      const { on, held } = switchIn(row, "Bots join in when useful");
      return row ? { words: textOf(/mb-chat-details__setting-text">([\s\S]*?)<\/span><\/span>/u.exec(row)?.[1] ?? ""), on, held } : null;
    };
    expect(joinIn(await details({ chat: KITCHEN, me: "1" }))).toEqual({
      words: "Bots join in when useful On: a bot may reply without being called. Off: only when called, then it listens for 30 minutes.",
      on: false,
      held: false
    });
    expect(joinIn(await details({ chat: chatOf({ botsJoinIn: true }), me: "2", manages: true }))).toMatchObject({ on: true, held: false });
    expect(joinIn(await details({ chat: chatOf({ botsJoinIn: true }), me: "2" }))).toEqual({
      words: "Bots join in when useful Only the person who started this chat and the home's owners and admins can change this.",
      on: true,
      held: true
    });
    expect(joinIn(await details({ chat: chatOf({ bots: [] }), me: "1" })), "no bots, no switch").toBeNull();
  });
});

describe("Chat details' small round buttons on keyboard focus", () => {
  // A bot's Make leader star (D-197) and its Remove: the secondary focus ring, 2px and set 2px off (docs/ui-style.md, 10).
  it("show the secondary focus ring", async () => {
    const css = stylesOf("MercbotChatDetails.vue");
    const ring = { outline: "2px solid rgb(var(--v-theme-secondary))", "outline-offset": "2px" };
    expect([rule(css, ".mb-chat-details__remove:focus-visible"), rule(css, ".mb-chat-details__lead:focus-visible")]).toEqual([ring, ring]);
  });
});

// Rename takes the pencil away, so the name's field takes the keyboard as it shows (Vuetify's autofocus): the person types
// at once, and leaving it saves, rather than the focus falling to the page.
describe("Renaming a chat from its details", () => {
  it("puts the keyboard in the name's field", async () => {
    const { html } = await rendered(MercbotChatDetails, { chat: KITCHEN, me: "1", manages: true }, (setup) => setup.startRename());
    const field = /<input[^>]*aria-label="Chat name"[^>]*>/u.exec(html)?.[0] ?? "";
    expect([/value="Kitchen reno"/u.test(field), /\sautofocus(?=[\s>=])/u.test(field)]).toEqual([true, true]);
  });
});
