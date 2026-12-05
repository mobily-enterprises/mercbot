import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_NATIVE_SOURCE, configureNativeSource } from "@jskit-ai/uploads-runtime/client";
import { rendered } from "./ssrRendered.js";

// The composer's + inside a phone app (JSKIT's uploads.nativeSource): Attach files is the phone's files picker, several
// at once, and Take a photo its camera, one photo, each attaching what the person chose; a source that fails says why
// in its own words, and cancelling attaches nothing. On the web there is no native source: Take a photo opens Mercbot's
// own camera (D-230). The phone's sources, the timeline and the attaching (useComposerFiles.js) are stand-ins that note
// what they're given.
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ setup: () => () => render("div") }) };
});
const attached = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/useComposerFiles.js", () => ({
  useComposerFiles: () => ({
    addFiles: async () => {},
    addFileList: async (files) => { attached.push(files.map((file) => file.name)); },
    addCopies: async () => {},
    remove: () => {},
    stopAll: () => {}
  })
}));
const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const CHAT = { id: "9", kind: "private", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [] };
const PROPS = { chat: CHAT, messages: [], me: "1", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };
const file = (name) => ({ name });

/** The panel's composer after `act`, with `source` as the phone's: what was picked from it, attached and reported. */
async function composerWith(source, act) {
  const picked = [];
  const failures = [];
  attached.length = 0;
  configureNativeSource(source && { ...source, pick: async (kind, options) => { picked.push([kind, options]); return source.pick(kind); } });
  let photographing = null;
  await rendered(MercbotChatPanel, { ...PROPS, onFailure: (error, words) => failures.push(words) }, async (panel) => {
    await act(panel);
    photographing = panel.photographing;
  });
  return { picked, attached: [...attached], failures, photographing };
}

afterEach(() => configureNativeSource(NO_NATIVE_SOURCE));

describe("the composer's + inside a phone app", () => {
  const PHONE = { available: true, sources: ["camera", "photos", "scan", "files"], pick: async (kind) => (kind === "files" ? [file("plan.pdf"), file("list.txt")] : [file(`${kind}.jpg`)]) };

  it("attaches files from the phone's files picker, several at once, and a photo from its camera, one", async () => {
    const seen = await composerWith(PHONE, async (panel) => {
      await panel.chooseFiles();
      await panel.takePhoto();
      await panel.fromPhone("scan");
    });
    expect(seen).toEqual({
      picked: [["files", { multiple: true }], ["camera", { multiple: false }], ["scan", { multiple: false }]],
      attached: [["plan.pdf", "list.txt"], ["camera.jpg"], ["scan.jpg"]],
      failures: [],
      photographing: false
    });
  });

  it("says why a source failed, in its own words, and attaches nothing when the person cancelled", async () => {
    const refusing = { ...PHONE, pick: async (kind) => { if (kind === "camera") throw new Error("Allow the camera in the phone's settings."); return []; } };
    const seen = await composerWith(refusing, async (panel) => {
      await panel.takePhoto();
      await panel.chooseFiles();
    });
    expect([seen.failures, seen.attached]).toEqual([["Allow the camera in the phone's settings."], [[]]]);
  });
});

describe("the composer's Take a photo on the web", () => {
  it("opens Mercbot's own camera, as there is no phone's", async () => {
    const seen = await composerWith(null, (panel) => panel.takePhoto());
    expect([seen.picked, seen.photographing]).toEqual([[], true]);
  });
});
