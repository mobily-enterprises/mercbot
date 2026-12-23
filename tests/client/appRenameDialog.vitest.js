import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Renaming an app (the owner, 1 Dec): the dialog sends the name, trimmed, once; it refuses an empty or over-long one
// before sending; it says the address stays; and the sidebar hears that the apps changed. The apps routes are stand-ins.
const api = vi.hoisted(() => ({ sent: [], answer: null }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    renameApp: async (slug, name) => {
      api.sent.push([slug, name]);
      if (api.refusal) throw api.refusal;
      return api.answer ?? { slug, name };
    }
  }
}));
const { default: AppRenameDialog } = await import("../../src/components/apps/AppRenameDialog.vue");

/** The dialog for study-2, its setup run through `steps` as it renders: what it emitted and what it showed. */
async function dialog(steps) {
  const emitted = [];
  const seen = {};
  await rendered(AppRenameDialog, {
    app: { slug: "study-2", name: "Study" },
    onRenamed: (name) => emitted.push(["renamed", name]),
    onFailed: (message) => emitted.push(["failed", message])
  }, (setup) => steps(setup, seen));
  return { emitted, seen };
}

describe("renaming an app", () => {
  it("sends the trimmed name once, tells the sidebar, and says the address stays", async () => {
    api.sent = [];
    const changed = vi.fn();
    vi.stubGlobal("window", new EventTarget());
    window.addEventListener("mercbot:apps-changed", changed);
    const { emitted, seen } = await dialog(async (setup, shown) => {
      shown.address = setup.address;
      setup.name = "  Study: maths  ";
      await setup.rename();
    });
    window.removeEventListener("mercbot:apps-changed", changed);
    expect(seen.address).toBe("/w/casa/apps/study-2");
    expect(api.sent).toEqual([["study-2", "Study: maths"]]);
    expect(emitted).toEqual([["renamed", "Study: maths"]]);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("sends a name pressed twice while it saves once", async () => {
    api.sent = [];
    vi.stubGlobal("window", new EventTarget());
    const { emitted } = await dialog(async (setup) => {
      setup.name = "Study: maths";
      await Promise.all([setup.rename(), setup.rename()]);
    });
    expect(api.sent).toEqual([["study-2", "Study: maths"]]);
    expect(emitted).toEqual([["renamed", "Study: maths"]]);
  });

  it("sends nothing for an empty name or one over 80 characters, and says the long one's limit", async () => {
    api.sent = [];
    const { emitted, seen } = await dialog(async (setup, shown) => {
      setup.name = "   ";
      await setup.rename();
      shown.blank = setup.problem;
      setup.name = "x".repeat(81);
      shown.problem = setup.problem;
      await setup.rename();
    });
    expect(api.sent).toEqual([]);
    expect(emitted).toEqual([]);
    expect([seen.blank, seen.problem]).toEqual(["", "At most 80 characters."]);
  });

  it("keeps the dialog and the name typed when the server refuses it, saying why beside the name", async () => {
    api.sent = [];
    api.refusal = Object.assign(new Error("Another app in this home is called Pantry. Choose another name."), { status: 409 });
    vi.stubGlobal("window", new EventTarget());
    const { emitted, seen } = await dialog(async (setup, shown) => {
      setup.name = "Pantry";
      await setup.rename();
      Object.assign(shown, { name: setup.name, problem: setup.problem });
      setup.name = "Pantry 2";
      shown.typing = setup.problem;
    });
    api.refusal = null;
    expect(emitted).toEqual([]);
    expect(seen).toEqual({ name: "Pantry", problem: "Another app in this home is called Pantry. Choose another name.", typing: "" });
  });

  it("says the app couldn't be renamed, never the server's own failure, when the server failed", async () => {
    api.sent = [];
    api.refusal = Object.assign(new Error("Internal server error."), { status: 500 });
    vi.stubGlobal("window", new EventTarget());
    const { emitted, seen } = await dialog(async (setup, shown) => {
      setup.name = "Pantry";
      await setup.rename();
      shown.problem = setup.problem;
    });
    api.refusal = null;
    expect([emitted, seen.problem]).toEqual([[], "The app couldn't be renamed. Something went wrong on Mercbot's side. Try again."]);
  });
});
