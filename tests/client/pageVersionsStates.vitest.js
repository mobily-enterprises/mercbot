import { h } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, rendered, wordsIn } from "./ssrRendered.js";

// A page's Versions (MercbotPageVersions.vue) when there's nothing to list or a read fails: a page with none says so, a
// read that failed says so in place instead of a list, with Try again, an Older versions read that failed says so under
// the list it leaves as it was, and a Restore that failed says so with nothing restored. The page routes are stand-ins;
// the dialog frame draws its body and actions in place.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => ({
  default: { setup: (_props, { slots }) => () => h("div", [slots.default?.(), slots.actions?.()]) }
}));
const routes = vi.hoisted(() => ({ versions: null, restore: null }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  pagesApi: {
    versions: (...args) => routes.versions(...args),
    restore: (...args) => routes.restore(...args)
  }
}));
const { default: MercbotPageVersions } = await import("../../src/components/mercbot/MercbotPageVersions.vue");

const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const FIRST = { versions: [{ id: "3", kind: "edit", at: "2026-12-01T10:00:00Z", current: true }, { id: "2", kind: "save", at: "2026-11-20T10:00:00Z", current: false }], more: true };
const props = { modelValue: true, botId: "7", chatId: "9", path: "/files/chat/Pages/diary.html", title: "Diary", botName: "Paige" };

beforeEach(() => {
  routes.versions = async () => FIRST;
  routes.restore = async () => FIRST;
});

/** Versions as the person sees it after `drive`: its rows' titles, its empty line, and what it says went wrong. */
async function versionsShown(drive) {
  const restored = [];
  const { html, setup } = await rendered(MercbotPageVersions, { ...props, onRestored: () => restored.push(true) }, async (state) => {
    await vi.waitFor(() => expect(state.versions).not.toBe(null));
    await drive?.(state);
  });
  return {
    rows: wordsIn(html, /class="v-list-item-title"/u),
    empty: wordsIn(html, /class="mb-versions__empty"/u),
    problem: wordsIn(html, /role="alert"/u),
    tryAgain: buttonNamed(html, "Try again") !== null,
    restored,
    setup
  };
}

describe("a page's Versions", () => {
  it("says a page with none has no saved versions yet", async () => {
    routes.versions = async () => ({ versions: [], more: false });
    const { rows, empty, problem } = await versionsShown();
    expect([rows, empty, problem]).toEqual([[], ["This page has no saved versions yet."], []]);
  });

  it("says the versions couldn't load when the read failed, with no list and no empty line", async () => {
    routes.versions = async () => { throw OFFLINE; };
    const { rows, empty, problem } = await versionsShown();
    expect([rows, empty, problem]).toEqual([[], [], ["The versions couldn't load."]]);
  });

  it("offers Try again when the read failed, which reads the versions again", async () => {
    routes.versions = async () => { throw OFFLINE; };
    const { rows, problem, tryAgain } = await versionsShown(async (state) => {
      routes.versions = async () => FIRST;
      await state.retry();
    });
    expect([rows, problem, tryAgain]).toEqual([["Changed by Paige (showing)", "Saved by Paige"], [], false]);
  });

  it("shows Try again beside what it says when the read failed", async () => {
    routes.versions = async () => { throw OFFLINE; };
    const { tryAgain } = await versionsShown();
    expect(tryAgain).toBe(true);
  });

  it("says the older versions couldn't load under the list it leaves as it was", async () => {
    const { rows, problem } = await versionsShown(async (state) => {
      routes.versions = async () => { throw OFFLINE; };
      await state.older();
    });
    expect([rows, problem]).toEqual([["Changed by Paige (showing)", "Saved by Paige"], ["The older versions couldn't load."]]);
  });

  it("says a version couldn't be restored when the Restore failed, and restores nothing", async () => {
    const { rows, problem, restored } = await versionsShown(async (state) => {
      routes.restore = async () => { throw OFFLINE; };
      await state.restore(state.versions[1]);
    });
    expect([rows, problem, restored]).toEqual([["Changed by Paige (showing)", "Saved by Paige"], ["That version couldn't be restored."], []]);
  });
});
