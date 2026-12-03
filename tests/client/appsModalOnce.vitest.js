import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Connect apps' Add to this home pressed twice while the app is being added is sent once (the button is pending,
// v-pending, never `disabled`, so the keyboard keeps its place); once it answered, it can be pressed again. The routes
// are stand-ins whose answers the test releases; the pause Add shows is the test's.
vi.mock("@jskit-ai/shell-web/client/directives/vPending", () => ({ vPending: {} }));
const sent = vi.hoisted(() => ({ installs: [] }));
const NOTION = { id: "notion", name: "Notion", category: "Productivity", badge: "b", installed: false, skills: [], accounts: [], actions: [], info: {} };
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    list: async () => ({ plugins: [NOTION], skills: [], managesHome: true }),
    install: (id) => new Promise((resolve, reject) => sent.installs.push({ id, resolve, reject }))
  },
  openSignIn: () => {}
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ sleep: async () => {} }));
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

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("Connect apps' Add pressed twice", () => {
  it("adds the app once, and takes the next press once the answer came", async () => {
    const page = bareMount(MercbotAppsModal, { modelValue: true, onFailure: () => {} });
    await settled();
    page.setup.install(NOTION);
    page.setup.install(NOTION);
    expect([sent.installs.map((entry) => entry.id), page.setup.busyId]).toEqual([["notion"], "notion"]);
    sent.installs[0].reject(Object.assign(new Error("down"), { status: 503 }));
    await settled();
    page.setup.install(NOTION);
    expect(sent.installs.map((entry) => entry.id)).toEqual(["notion", "notion"]);
    page.unmount();
  });
});
