import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A bot's Knowledge editor keeps what the person typed (D-107): closing it with text not yet added, or changes not yet
// saved (its ×, Cancel, Escape or a click outside), asks first, and only Discard lets it go; with nothing typed or
// changed it closes at once. The knowledge's state is a stand-in the section reads as it would the real one.
const state = vi.hoisted(() => ({ editor: null, known: null }));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: ref(1280) }) }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotIconButton.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/useBotKnowledge.js", () => ({
  pieceLine: () => "",
  pieceProgress: () => ({ shown: false, value: null }),
  useBotKnowledge: () => ({
    known: state.known,
    loadFailed: ref(false),
    pieces: ref([]),
    summary: ref(null),
    adding: ref(false),
    editor: state.editor,
    removing: ref(null),
    load: () => {},
    openNew: () => {},
    openPiece: () => {},
    saveEditor: () => {},
    addFiles: () => {},
    confirmRemove: () => {},
    retry: () => {}
  })
}));
const { default: MercbotKnowledgeSection } = await import("../../src/components/mercbot/MercbotKnowledgeSection.vue");

const BOT = { id: "7", name: "Chef" };
const NEW = { id: null, kind: "text", title: "", text: "", original: "", loading: false, saving: false, problem: "" };
const OPENED = { id: "4", kind: "text", title: "Prices", text: "Tea £2", original: "Tea £2", loading: false, saving: false, problem: "" };

/** The section mounted with `editor` open, for someone who may change the bot's knowledge. */
function mounted(editor) {
  state.editor = ref({ ...editor });
  state.known = ref({ canChange: true, limits: { inMind: 40000 } });
  return bareMount(MercbotKnowledgeSection, { bot: BOT, tab: "details" });
}

describe("the Knowledge editor", () => {
  it("asks before closing over text typed and not yet added, and keeps it until Discard", () => {
    const { setup, unmount } = mounted({ ...NEW, title: "Prices", text: "Tea £2, coffee £3" });
    setup.editorOpen = false;
    expect([state.editor.value?.text, setup.discarding]).toEqual(["Tea £2, coffee £3", true]);
    setup.discarding = false;
    expect(state.editor.value?.text, "Cancel on the question goes back to the text").toBe("Tea £2, coffee £3");
    setup.editorOpen = false;
    setup.discard();
    expect([state.editor.value, setup.discarding]).toEqual([null, false]);
    unmount();
  });

  it("asks before closing over changes to a piece not yet saved", () => {
    const { setup, unmount } = mounted({ ...OPENED, text: "Tea £2.50" });
    setup.editorOpen = false;
    expect([state.editor.value?.text, setup.discarding]).toEqual(["Tea £2.50", true]);
    unmount();
  });

  it("closes at once with nothing typed", () => {
    const empty = mounted(NEW);
    empty.setup.editorOpen = false;
    expect([state.editor.value, empty.setup.discarding]).toEqual([null, false]);
    empty.unmount();
  });

  it("closes at once for a piece opened and left as it was", () => {
    const opened = mounted(OPENED);
    opened.setup.editorOpen = false;
    expect([state.editor.value, opened.setup.discarding]).toEqual([null, false]);
    opened.unmount();
  });
});
