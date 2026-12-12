import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// Settings → General's Home name (D-103): Escape over a change being typed puts back the kept name and goes no further
// (Settings stays open); with no change it leaves Escape to Settings. A name heard from the server shows in the field
// unless a change is being typed there. A save tells the shell the home is renamed. The rename route is a stand-in that
// keeps the name it's given; v-pending is a browser's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  useHomes: () => ({ rename: async (_slug, name) => ({ name: name.trim() }) })
}));
const { default: MercbotHomeName } = await import("../../src/components/mercbot/MercbotHomeName.vue");

/** Home name for an owner of Rossi, as Settings holds it: the home, and what it told the shell. */
function mountName() {
  const page = reactive({ home: { name: "Rossi", slug: "rossi" }, notified: [] });
  const mounted = bareMountChild(MercbotHomeName, () => ({ home: page.home, manages: true, onNotify: (words) => page.notified.push(words) }));
  return { page, field: mounted.state, unmount: mounted.unmount };
}
/** An Escape keydown, noting whether it was stopped. */
const escape = () => ({ key: "Escape", stopped: 0, stopPropagation() { this.stopped += 1; } });

describe("Escape in Home name", () => {
  it("puts back the kept name over a change, and goes no further", () => {
    const { field, unmount } = mountName();
    field().draft = "Rossi family";
    const key = escape();
    field().putBack(key);
    expect([field().draft, key.stopped]).toEqual(["Rossi", 1]);
    unmount();
  });

  it("leaves Escape to Settings with no change", () => {
    const { field, unmount } = mountName();
    const key = escape();
    field().putBack(key);
    expect([field().draft, key.stopped]).toEqual(["Rossi", 0]);
    unmount();
  });
});

describe("a home name heard from the server", () => {
  it("shows in the field", async () => {
    const { page, field, unmount } = mountName();
    page.home = { ...page.home, name: "Casa Rossi" };
    await promiseSteps();
    expect(field().draft).toBe("Casa Rossi");
    unmount();
  });

  it("leaves a change being typed as it is", async () => {
    const { page, field, unmount } = mountName();
    field().draft = "Rossi family";
    page.home = { ...page.home, name: "Casa Rossi" };
    await promiseSteps();
    expect(field().draft).toBe("Rossi family");
    unmount();
  });
});

describe("saving Home name", () => {
  it("tells the shell the home is renamed", async () => {
    const { page, field, unmount } = mountName();
    field().draft = "  Rossi family ";
    await field().save();
    expect([page.notified, field().draft]).toEqual([["Home renamed"], "Rossi family"]);
    unmount();
  });
});
