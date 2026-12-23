import { createSSRApp, h, ref, shallowRef } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";
import { bareMount } from "./bareMount.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A bot's card and a person's card as cards (amazing mode, D-322; plan item 35): the member card Classic shows in its
// Details, on the shared dialog frame, so where the shell gives the chat a place for cards it comes up there as a card,
// and is the dialog anywhere else; opened by id (memberCards.js), telling the shell what Classic's card tells it. The
// dialogs a bot's card opens, Change template and Knowledge's editor, are on the frame too, so they come up as cards as
// well. The member card itself is a stand-in saying what it was given; the dialog is drawn in place, saying it's one;
// the bot routes and the knowledge are stand-ins, and the parts with screens of their own render nothing.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      inheritAttrs: false,
      setup: (_props, { slots }) => () => render("div", { class: "v-dialog", role: "dialog" }, slots.default?.())
    })
  };
});
vi.mock("../../src/components/mercbot/MercbotMemberCard.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    default: defineComponent({
      name: "MercbotMemberCard",
      props: { member: { type: Object, default: null }, chat: { type: Object, default: null } },
      setup: (props) => () => render("div", { class: "member" }, `member ${JSON.stringify(props.member)} chat ${JSON.stringify(props.chat)}`)
    })
  };
});
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { homeTemplates: () => new Promise(() => {}), homeTemplate: () => new Promise(() => {}), changeTemplate: async () => ({}) }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateBrowser.vue", () => none);
vi.mock("../../src/components/templates/TemplateAvatar.vue", () => none);
vi.mock("../../src/components/templates/TemplateTested.vue", () => none);
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: {} }));
vi.mock("../../src/components/mercbot/MercbotTemplateDraft.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
const knowledge = vi.hoisted(() => ({ editor: null }));
vi.mock("../../src/components/mercbot/useBotKnowledge.js", async () => {
  const { ref: state } = await import("vue");
  return {
    pieceLine: () => "",
    pieceProgress: () => ({ shown: false, value: null }),
    useBotKnowledge: () => ({
      known: state({ canChange: true, limits: { inMind: 40000 } }), loadFailed: state(false), pieces: state([]), summary: state(null),
      adding: state(false), editor: knowledge.editor, removing: state(null), load: () => {}, openNew: () => {}, openPiece: () => {},
      saveEditor: () => {}, addFiles: () => {}, confirmRemove: () => {}, retry: () => {}
    })
  };
});

const { memberCardListeners, memberOf, useMemberCards } = await import("../../src/components/mercbot/memberCards.js");
const { default: MercbotBotCard } = await import("../../src/components/mercbot/MercbotBotCard.vue");
const { default: MercbotPersonCard } = await import("../../src/components/mercbot/MercbotPersonCard.vue");
const { default: MercbotChangeTemplateDialog } = await import("../../src/components/mercbot/MercbotChangeTemplateDialog.vue");
const { default: MercbotKnowledgeSection } = await import("../../src/components/mercbot/MercbotKnowledgeSection.vue");

const CHEF = { id: "7", name: "Chef" };
const ANNA = { id: "2", name: "Anna Rossi", roleLabel: "Member" };
const words = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim().replaceAll("&quot;", "\"").replaceAll("&#39;", "'");

/** `component` drawn with `props`, with the chat's place for cards when `place` names one: what shows in place (whether
 * it's a dialog, and its words) and what shows in the chat. */
async function rendered(component, props, place = null) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.provide(CHAT_CARD_HOST_KEY, { element: shallowRef(place) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.config.warnHandler = () => {};
  const context = {};
  const html = await renderToString(app, context);
  return { dialog: html.includes('role="dialog"'), here: words(html), card: words(String(context.teleports?.[place] ?? "")) };
}

describe("which member a card is for", () => {
  it("is a bot of the home's team by its id, or none when the team hasn't it", () => {
    expect([memberOf("bot", 7, { teamBots: [CHEF] }), memberOf("bot", "8", { teamBots: [CHEF] })]).toEqual([{ kind: "bot", bot: CHEF }, null]);
  });

  it("is a person among the home's people by their id, else known by the name given", () => {
    expect([memberOf("person", "2", { people: [ANNA] }), memberOf("person", "3", { people: [ANNA] }, "Ben")])
      .toEqual([{ kind: "person", person: ANNA }, { kind: "person", person: { id: "3", name: "Ben" } }]);
  });
});

describe("what a member's card tells the shell", () => {
  it("renames, archives and brings back the bot shown, and opens Settings, as the shell's commands", () => {
    const told = [];
    const on = memberCardListeners((...args) => told.push(args), () => 7);
    on.rename("Pepper");
    on["archive-bot"]();
    on["unarchive-bot"]();
    on["open-settings"]("general");
    on["open-settings"]({ section: "recurring-tasks", bot: "7" });
    expect(told).toEqual([
      ["command", { name: "renameBot", args: { botId: "7", name: "Pepper" } }],
      ["command", { name: "archiveBot", args: { botId: "7" } }],
      ["command", { name: "unarchiveBot", args: { botId: "7" } }],
      ["command", { name: "openSettings", args: { section: "general" } }],
      ["command", { name: "openSettings", args: { section: "recurring-tasks", bot: "7" } }]
    ]);
  });

  it("passes its news on as it is, a notice with its action", () => {
    const told = [];
    const on = memberCardListeners((...args) => told.push(args), () => "7");
    on["open-chat"]("12");
    on.notify("Additions saved", "undo");
    expect(told).toEqual([["open-chat", "12"], ["notify", "Additions saved", "undo"]]);
  });
});

describe("opening a bot's or a person's card", () => {
  it("asks for the bot's card, then the person's, by id, and puts it away", () => {
    const cards = useMemberCards();
    cards.openBotCard(7);
    const bot = cards.shown.value;
    useMemberCards().openPersonCard("2", "Anna Rossi");
    const person = cards.shown.value;
    cards.closeMemberCard();
    expect([bot, person, cards.shown.value]).toEqual([{ kind: "bot", id: "7" }, { kind: "person", id: "2", name: "Anna Rossi" }, null]);
  });
});

describe("a bot's card", () => {
  const props = { open: true, botId: "7", teamBots: [CHEF], homeName: "Rossi family" };

  it("comes up in the chat as a card, the bot's member card beside no chat, and no dialog", async () => {
    const { dialog, card } = await rendered(MercbotBotCard, props, "#cards");
    expect([dialog, card]).toEqual([false, 'Chef\'s card member {"kind":"bot","bot":{"id":"7","name":"Chef"}} chat null']);
  });

  it("is the dialog where the chat has no place for cards", async () => {
    const { dialog, here, card } = await rendered(MercbotBotCard, props);
    expect([dialog, here, card]).toEqual([true, 'Chef\'s card member {"kind":"bot","bot":{"id":"7","name":"Chef"}} chat null', ""]);
  });

  it("says a bot the home's team hasn't isn't in the home any more", async () => {
    const { card } = await rendered(MercbotBotCard, { ...props, botId: "8" }, "#cards");
    expect(card).toBe("Bot's card This bot isn't in Rossi family any more.");
  });

  it("renames the bot as renameBot, and goes to its chat on Message, putting the card away", () => {
    const told = [];
    const shown = bareMount(MercbotBotCard, {
      ...props, onCommand: (command) => told.push(command), onMessage: (member) => told.push(["message", member.bot.id]), onClose: () => told.push("close")
    });
    shown.setup.listeners.rename("Pepper");
    shown.setup.listeners.message({ kind: "bot", bot: CHEF });
    shown.unmount();
    expect(told).toEqual([{ name: "renameBot", args: { botId: "7", name: "Pepper" } }, ["message", "7"], "close"]);
  });
});

describe("a person's card", () => {
  const props = { open: true, userId: "2", people: [ANNA], me: "1" };

  it("comes up in the chat as a card, the person's member card beside no chat", async () => {
    const { dialog, card } = await rendered(MercbotPersonCard, props, "#cards");
    expect([dialog, card]).toEqual([false, 'Anna Rossi\'s card member {"kind":"person","person":{"id":"2","name":"Anna Rossi","roleLabel":"Member"}} chat null']);
  });

  it("names someone the home's people don't list by the name given, and the person's own card as theirs", async () => {
    const gone = await rendered(MercbotPersonCard, { ...props, userId: "3", name: "Ben" }, "#cards");
    const own = await rendered(MercbotPersonCard, { ...props, userId: "1", people: [{ id: "1", name: "Marta" }] }, "#cards");
    expect([gone.card.split(" member")[0], own.card.split(" member")[0]]).toEqual(["Ben's card", "Your card"]);
  });
});

describe("the dialogs a bot's card opens", () => {
  it("Change template comes up in the chat as a card, its picker's ways to make one in it, and no dialog", async () => {
    const { dialog, card } = await rendered(MercbotChangeTemplateDialog, { modelValue: true, bot: { ...CHEF, template: null } }, "#cards");
    expect([dialog, card]).toEqual([false, "Change Chef's template Nothing that fits? Start from this bot Make a new template"]);
  });

  it("Change template is the dialog where the chat has no place for cards", async () => {
    const { dialog, card } = await rendered(MercbotChangeTemplateDialog, { modelValue: true, bot: { ...CHEF, template: null } });
    expect([dialog, card]).toEqual([true, ""]);
  });

  it("Knowledge's editor comes up in the chat as a card, with its fields and Add, and no dialog", async () => {
    knowledge.editor = ref({ id: null, kind: "text", title: "", text: "", original: "", loading: false, saving: false, problem: "" });
    const { dialog, card } = await rendered(MercbotKnowledgeSection, { bot: CHEF, tab: "details" }, "#cards");
    expect(dialog).toBe(false);
    expect(card).toBe("Add text to Chef's knowledge Name Text 0 characters. Up to 40,000 in all are always in mind; longer text is searched first. Cancel Add");
  });

  it("Knowledge's editor and Change template hold their Close while they save, as their Classic dialogs did", async () => {
    /** Whether the card's Close is drawn disabled. */
    const closeHeld = async (component, props, drive = () => {}) => {
      const app = createSSRApp({ render: () => h(component, props) });
      app.provide(CHAT_CARD_HOST_KEY, { element: shallowRef("#cards") });
      app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
      app.config.warnHandler = () => {};
      app.mixin({ serverPrefetch() { if (this.$.type === component) drive(this.$.setupState); } });
      const context = {};
      await renderToString(app, context);
      const close = String(context.teleports?.["#cards"] ?? "").match(/<button[^>]*aria-label="Close"[^>]*>/u)?.[0] ?? "";
      return /\sdisabled(=|\s|>)/u.test(close);
    };
    knowledge.editor = ref({ id: "4", kind: "text", title: "Prices", text: "Tea £3", original: "Tea £2", loading: false, saving: true, problem: "" });
    const saving = await closeHeld(MercbotKnowledgeSection, { bot: CHEF, tab: "details" });
    knowledge.editor = ref({ id: "4", kind: "text", title: "Prices", text: "Tea £3", original: "Tea £2", loading: false, saving: false, problem: "" });
    const editing = await closeHeld(MercbotKnowledgeSection, { bot: CHEF, tab: "details" });
    const changing = await closeHeld(MercbotChangeTemplateDialog, { modelValue: true, bot: { ...CHEF, template: null } }, (setup) => { setup.busy = true; });
    expect([saving, editing, changing]).toEqual([true, false, true]);
  });

  it("Change template, as Classic's dialog, stays open on a click outside while a template is drafted, and closes on one otherwise", async () => {
    const closes = async (drafting) => {
      const told = [];
      const { drawn } = await renderedWithPresses(
        MercbotChangeTemplateDialog,
        { modelValue: true, bot: { ...CHEF, template: null }, "onUpdate:modelValue": (value) => told.push(value) },
        { drive: (setup) => { setup.drafting = drafting; } }
      );
      pressOf(drawn, "VDialog", undefined, "onClick:outside")({});
      pressOf(drawn, "VDialog", undefined, "onUpdate:modelValue")(false);
      return told;
    };
    expect([await closes("new"), await closes("")]).toEqual([[], [false]]);
  });

  it("Knowledge's editor is the dialog where the chat has no place for cards", async () => {
    knowledge.editor = ref({ id: "4", kind: "text", title: "Prices", text: "Tea £2", original: "Tea £2", loading: false, saving: false, problem: "" });
    const { dialog, here, card } = await rendered(MercbotKnowledgeSection, { bot: CHEF, tab: "details" });
    expect([dialog, here, card]).toEqual([true, "Knowledge Nothing yet. Add a price list, a manual or a book. Add text Add file Prices Name Text Tea £2 6 characters. Up to 40,000 in all are always in mind; longer text is searched first. Cancel Save", ""]);
  });
});
