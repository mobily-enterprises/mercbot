import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// A sidebar section folded by its header (useSidebarCommands' toggleSection): it folds at once and the fold is saved on
// the server. The route is a stand-in that records each call and refuses when the test says.
const route = vi.hoisted(() => ({ calls: [], refuse: null }));
vi.mock("@jskit-ai/http-runtime/client", () => ({
  createHttpClient: () => ({
    async request(url, options = {}) {
      route.calls.push({ url, method: options.method || "GET", body: options.body });
      if (route.refuse) throw route.refuse;
      return { section: { id: "3", name: "Work", collapsed: options.body?.collapsed } };
    }
  })
}));
const { useSidebarCommands } = await import("../../src/components/mercbot/useSidebarCommands.js");

beforeEach(() => {
  route.calls.length = 0;
  route.refuse = null;
  setCurrentHome("rossi");
});

function commandsWith(sections) {
  const reportFailure = vi.fn();
  const { runCommand } = useSidebarCommands({ sections, reportFailure });
  return { runCommand, reportFailure };
}

describe("folding a sidebar section", () => {
  it("folds it at once and saves the fold", async () => {
    const sections = ref([{ id: "3", name: "Work", collapsed: false }, { id: "4", name: "Home", collapsed: false }]);
    const { runCommand, reportFailure } = commandsWith(sections);
    await runCommand({ name: "toggleSection", args: { section: sections.value[0] } });
    expect(sections.value.map((section) => section.collapsed)).toEqual([true, false]);
    expect(route.calls).toEqual([{ url: "/api/w/rossi/chat-sections/3", method: "PATCH", body: { collapsed: true } }]);
    expect(reportFailure).not.toHaveBeenCalled();
  });

  it("unfolds it again, saying so, when the server refuses the fold", async () => {
    route.refuse = Object.assign(new Error("Server error"), { status: 500 });
    const sections = ref([{ id: "3", name: "Work", collapsed: false }, { id: "4", name: "Home", collapsed: false }]);
    const { runCommand, reportFailure } = commandsWith(sections);
    await runCommand({ name: "toggleSection", args: { section: sections.value[0] } });
    expect(sections.value.map((section) => section.collapsed)).toEqual([false, false]);
    expect(reportFailure.mock.calls).toEqual([["That didn't work. Try again.", route.refuse]]);
  });
});
