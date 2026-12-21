import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Connect apps' Add to this home and Remove show "Adding…" or "Removing…" as long as the server takes, and no longer
// (Speed pass, M1-5): nothing holds them for a set pause once the answer came. The routes are stand-ins that answer at
// once; the clock is the test's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const NOTION = { id: "notion", name: "Notion", category: "Productivity", badge: "b", installed: false, skills: [], accounts: [], actions: [], info: {} };
const ADDED = { ...NOTION, installed: true };
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    list: async () => ({ plugins: [NOTION], skills: [], managesHome: true }),
    install: async () => ({ plugins: [ADDED] }),
    uninstall: async () => ({ plugins: [NOTION] })
  },
  openSignIn: () => {}
}));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })) }) };
});
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  return { useDisplay: () => ({ width: ref(1200), smAndDown: ref(false) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

afterEach(() => vi.useRealTimers());

describe("Connect accounts' Add and Remove", () => {
  it("are done as the server answers, with no pause of their own", async () => {
    vi.useFakeTimers();
    const page = bareMount(MercbotAppsModal, { modelValue: true, onFailure: () => {} });
    await vi.advanceTimersByTimeAsync(0);
    const adding = page.setup.install(NOTION);
    await vi.advanceTimersByTimeAsync(0);
    expect([page.setup.busyId, page.setup.plugins.map((entry) => entry.installed)]).toEqual(["", [true]]);
    await adding;
    const removing = page.setup.uninstall(ADDED);
    await vi.advanceTimersByTimeAsync(0);
    expect([page.setup.busyId, page.setup.plugins.map((entry) => entry.installed)]).toEqual(["", [false]]);
    await removing;
    page.unmount();
  });
});
