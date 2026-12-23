import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// What a copy built on Mercbot adds to a person's card (extensions.js personActions, D-226): on another person's card,
// given that person, and never on the person's own card or on a bot's. The extensions are a stand-in with one action that
// shows whom it was given; the card's own parts are the stand-ins memberCardStates uses.
// Block and Unblock (D-227) read a stand-in block list in which Ben is blocked.
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({ useBlocks: () => ({ isBlocked: (id) => String(id) === "5", block: async () => {}, unblock: async () => {} }) }));
vi.mock("../../src/components/mercbot/extensions.js", async () => {
  const { defineComponent, h } = await import("vue");
  const Marker = defineComponent({ props: { person: { type: Object, required: true } }, setup: (props) => () => h("span", { "data-added-for": props.person.id }) });
  return { default: { botActions: [], personActions: [{ component: Marker }], messageActions: [], pageActions: [] } };
});
const api = vi.hoisted(() => ({}));
const answer = vi.hoisted(() => (name, fallback) => (...args) => (api[name] ? api[name](...args) : fallback()));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { instructions: answer("instructions", () => new Promise(() => {})), library: answer("library", () => new Promise(() => {})) }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { routinesOf: answer("routinesOf", async () => ({ routines: [] })), routinesIn: answer("routinesIn", async () => ({ routines: [] })) }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { watches: async () => ({ watches: [] }) } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => none);
vi.mock("../../src/components/files/FileBrowser.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotArchive.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotMain.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChangeTemplateDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotContextMenu.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotGithubReposSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotKnowledgeSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotRoomsMemorySection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      props: { modelValue: Boolean, title: { type: String, default: "" } },
      setup: (props) => () => h("div", { "data-question": props.title, "data-open": String(props.modelValue) })
    })
  };
});

const { default: MercbotMemberCard } = await import("../../src/components/mercbot/MercbotMemberCard.vue");

const BEN = { id: "5", name: "Ben", role: "member" };
const CARLA = { id: "6", name: "Carla", role: "member" };
const ANNA = { id: "2", name: "Anna", role: "owner" };
const CHEF = { id: "7", name: "Chef", madeBy: "2" };
const card = async (member) => (await rendered(MercbotMemberCard, { member, me: "2", allBots: [CHEF] })).html;

describe("a person's card", () => {
  it("shows what a copy adds for another person, given that person", async () => {
    expect(await card({ kind: "person", person: BEN })).toContain('data-added-for="5"');
  });

  it("never shows it on the person's own card", async () => {
    expect(await card({ kind: "person", person: ANNA })).not.toContain("data-added-for");
  });

  it("never shows it on a bot's card", async () => {
    expect(await card({ kind: "bot", bot: CHEF })).not.toContain("data-added-for");
  });
});

describe("blocking from a person's card", () => {
  const buttonWords = (html) => /class="[^"]*mb-card__block[^"]*"[\s\S]*?<span class="v-btn__content"[^>]*>(?:<!--[^>]*-->|\s)*([A-Za-z]+)/u.exec(html)?.[1] ?? null;

  it("offers Block for someone not blocked and Unblock for someone blocked", async () => {
    expect(buttonWords(await card({ kind: "person", person: CARLA }))).toBe("Block");
    expect(buttonWords(await card({ kind: "person", person: BEN }))).toBe("Unblock");
  });

  it("offers neither on the person's own card", async () => {
    expect(await card({ kind: "person", person: ANNA })).not.toContain("mb-card__block");
  });

  it("offers neither on a bot's card", async () => {
    expect(await card({ kind: "bot", bot: CHEF })).not.toContain("mb-card__block");
  });
});
