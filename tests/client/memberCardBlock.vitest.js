import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Blocking another person from their card (D-227): Block asks first, and only its confirmation blocks them, telling the
// shell; Unblock acts at once and tells the shell; a block list that refused hands the refusal to the shell. The block
// list is a stand-in in which Ben is blocked, noting each change and refusing when `refusal` is set; the card's own parts
// are the stand-ins memberCardStates uses, its question a stand-in drawing nothing.
const list = vi.hoisted(() => ({ calls: [], refusal: null }));
vi.mock("../../src/components/mercbot/useBlocks.js", () => ({
  useBlocks: () => ({
    isBlocked: (id) => String(id) === "5",
    block: async (id) => { list.calls.push(["block", id]); if (list.refusal) throw list.refusal; },
    unblock: async (id) => { list.calls.push(["unblock", id]); if (list.refusal) throw list.refusal; }
  })
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { instructions: () => new Promise(() => {}), library: () => new Promise(() => {}) } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { routinesOf: async () => ({ routines: [] }), routinesIn: async () => ({ routines: [] }) } }));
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
  const { defineComponent } = await import("vue");
  return { default: defineComponent({ name: "MercbotConfirmDialog", props: { modelValue: Boolean, title: { type: String, default: "" } }, render: () => null }) };
});
const { default: MercbotMemberCard } = await import("../../src/components/mercbot/MercbotMemberCard.vue");

const BEN = { id: "5", name: "Ben", roleLabel: "Member" };
const CARLA = { id: "6", name: "Carla", roleLabel: "Member" };
const REFUSED = Object.assign(new Error("That didn't work. Try again."), { status: 503 });

/** `person`'s card as Anna (2) sees it: what it drew, its state, and what it told the shell. */
async function card(person, refusal = null) {
  list.calls = [];
  list.refusal = refusal;
  const told = [];
  const shown = await renderedWithPresses(MercbotMemberCard, {
    member: { kind: "person", person }, me: "2",
    onNotify: (words) => told.push(["notify", words]), onFailure: (error) => told.push(["failure", error])
  });
  return { ...shown, told };
}
const blockQuestion = (drawn) => drawn.find((each) => each.name === "MercbotConfirmDialog" && each.props.title.startsWith("Block "));

describe("Block on a person's card", () => {
  it("asks first, blocking no one yet", async () => {
    const { drawn, setup, told } = await card(CARLA);
    pressOf(drawn, "VBtn", "Block")();
    expect([setup.askingBlock, blockQuestion(drawn).props.title, list.calls, told]).toEqual([true, "Block Carla?", [], []]);
  });

  it("blocks them once confirmed, and tells the shell", async () => {
    const { drawn, setup, told } = await card(CARLA);
    setup.askingBlock = true;
    await blockQuestion(drawn).given.onConfirm();
    expect([list.calls, told, setup.askingBlock]).toEqual([[["block", "6"]], [["notify", "Carla is blocked"]], false]);
  });

  it("hands a refused block to the shell", async () => {
    const { drawn, told } = await card(CARLA, REFUSED);
    await blockQuestion(drawn).given.onConfirm();
    expect(told).toEqual([["failure", REFUSED]]);
  });
});

describe("Unblock on a person's card", () => {
  it("unblocks them at once, without asking, and tells the shell", async () => {
    const { drawn, setup, told } = await card(BEN);
    await pressOf(drawn, "VBtn", "Unblock")();
    expect([list.calls, told, setup.askingBlock]).toEqual([[["unblock", "5"]], [["notify", "Ben is unblocked"]], false]);
  });

  it("hands a refused unblock to the shell", async () => {
    const { drawn, told } = await card(BEN, REFUSED);
    await pressOf(drawn, "VBtn", "Unblock")();
    expect(told).toEqual([["failure", REFUSED]]);
  });
});
