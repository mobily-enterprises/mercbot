import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { buttonNamed, rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// A page's Versions (D-63, D-74) come a page at a time, as an app's do: while older ones follow, Older versions reads the
// next page (`before` the last one shown) and adds it under the list, so every kept version can be read and restored.
// The page routes are stand-ins; the dialog frame draws its body and actions in place.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: { setup: (_props, { slots }) => () => h("div", [slots.default?.(), slots.actions?.()]) }
}));
const asked = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  pagesApi: {
    versions: async (botId, path, chat, before) => {
      asked.push([botId, path, chat, before]);
      return before
        ? { versions: [{ id: "1", kind: "save", at: "2026-11-01T10:00:00Z", current: false }], more: false }
        : { versions: [{ id: "3", kind: "edit", at: "2026-12-01T10:00:00Z", current: true }, { id: "2", kind: "save", at: "2026-11-20T10:00:00Z", current: false }], more: true };
    }
  }
}));
const { default: MercbotPageVersions } = await import("../../src/components/mercbot/MercbotPageVersions.vue");

const props = { modelValue: true, botId: "7", chatId: "9", path: "/files/chat/Pages/diary.html", title: "Diary", botName: "Paige" };

describe("a page's versions past the first page", () => {
  it("offers Older versions while older ones follow", async () => {
    asked.length = 0;
    const { html, text } = await rendered(MercbotPageVersions, props, async (setup) => {
      await nextTurn();
      expect(setup.versions?.length).toBe(2);
    });
    expect(asked).toEqual([["7", "/files/chat/Pages/diary.html", "9", undefined]]);
    expect(text).toContain("Changed by Paige (showing)");
    expect(buttonNamed(html, "Older versions")).not.toBe(null);
  });

  it("adds the next page under the list, read before the last one shown, and offers no more once none follow", async () => {
    asked.length = 0;
    const { html, text } = await rendered(MercbotPageVersions, props, async (setup) => {
      await nextTurn();
      expect(setup.versions?.length).toBe(2);
      await setup.older();
    });
    expect(asked).toEqual([["7", "/files/chat/Pages/diary.html", "9", undefined], ["7", "/files/chat/Pages/diary.html", "9", "2"]]);
    expect(text.match(/Changed by Paige \(showing\)|Saved by Paige/gu)).toEqual(["Changed by Paige (showing)", "Saved by Paige", "Saved by Paige"]);
    expect(buttonNamed(html, "Older versions")).toBe(null);
  });
});
