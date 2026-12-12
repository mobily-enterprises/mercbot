import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A bot's Knowledge (D-107) for someone who can't change it: "Nothing yet." with no suggestion to add, who can change it,
// and no Add or Remove; and Remove's question for a file's piece, which leaves the file in the bot's Files, and for a
// text's. The knowledge's state is a stand-in the section reads as it would the real one; v-pending is a browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const state = vi.hoisted(() => ({ known: null, pieces: null, removing: null }));
vi.mock("../../src/components/mercbot/useBotKnowledge.js", () => ({
  pieceLine: (piece) => `${piece.kind === "file" ? "File" : "Text"} · always in mind`,
  pieceProgress: () => ({ shown: false, value: null }),
  useBotKnowledge: () => ({
    known: state.known, loadFailed: ref(false), pieces: state.pieces, summary: ref(null), adding: ref(false), editor: ref(null),
    removing: state.removing, load: () => {}, openNew: () => {}, openPiece: () => {}, saveEditor: () => {}, addFiles: () => {},
    confirmRemove: () => {}, retry: () => {}
  })
}));
const { default: MercbotKnowledgeSection } = await import("../../src/components/mercbot/MercbotKnowledgeSection.vue");

const BOT = { id: "7", name: "Chef" };
const PRICES = { id: "1", kind: "text", title: "Prices", state: "ready" };
const HANDBOOK = { id: "2", kind: "file", title: "Handbook.pdf", state: "ready" };

/** Chef's Knowledge holding `pieces`, for someone who can or can't change it, removing `removing`. */
async function section(canChange, pieces, removing = null) {
  state.known = ref({ canChange, limits: { inMind: 40000 } });
  state.pieces = ref(pieces);
  state.removing = ref(removing);
  return renderedWithPresses(MercbotKnowledgeSection, { bot: BOT, tab: "details" });
}
const sentence = (html) => wordsIn(html, /^<p class="mb-knowledge__sentence"/u);
const pills = (drawn) => drawn.filter((each) => each.name === "MercbotPill" || each.name === "MercbotIconButton").map((each) => each.props.label ?? each.words);

describe("a bot's Knowledge for someone who can't change it", () => {
  it("says Nothing yet., with no suggestion to add", async () => {
    expect(sentence((await section(false, [])).html)).toEqual(["Nothing yet."]);
  });

  it("says who changes what it knows, with no Add text or Add file", async () => {
    const { html, drawn } = await section(false, []);
    expect([wordsIn(html, /^<p class="mb-knowledge__note"/u), pills(drawn)]).toEqual([
      ["Only the person who made Chef and the home's owners and admins change what it knows."], []
    ]);
  });

  it("offers no Remove for a piece", async () => {
    const { drawn } = await section(false, [PRICES]);
    expect(pills(drawn)).toEqual([]);
  });
});

describe("a bot's Knowledge for someone who can change it", () => {
  it("suggests what to add, with Add text and Add file, and Remove for each piece", async () => {
    const empty = await section(true, []);
    const holding = await section(true, [PRICES]);
    expect([sentence(empty.html), pills(empty.drawn), pills(holding.drawn)]).toEqual([
      ["Nothing yet. Add a price list, a manual or a book."], ["Add text", "Add file"], ["Remove Prices", "Add text", "Add file"]
    ]);
  });
});

describe("removing a piece of a bot's Knowledge", () => {
  /** Remove's question for `piece`: its title and words. */
  async function question(piece) {
    const { drawn } = await section(true, [piece], piece);
    const asked = drawn.filter((each) => each.name === "MercbotConfirmDialog").map((each) => each.props).find((each) => each.confirmLabel === "Remove");
    return [asked.modelValue, asked.title, asked.text];
  }

  it("says a file's piece leaves the file in the bot's Files", async () => {
    expect(await question(HANDBOOK)).toEqual([true, "Remove Handbook.pdf?", "Chef will no longer know it. The file stays in its Files."]);
  });

  it("says a text's piece is no longer known", async () => {
    expect(await question(PRICES)).toEqual([true, "Remove Prices?", "Chef will no longer know it."]);
  });
});
