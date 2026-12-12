import { reactive, ref } from "vue";
import { expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// An app's frame as the window crosses the expanded width (a tablet turned, a window narrowed to a phone's): the list
// pane and the supporting pane come and go (D-170), and the screen on show stays the same screen, so a dialog open on it
// (an add form) stays open with what was typed. The window's width is the test's.
const calls = vi.hoisted(() => ({ route: null, queries: [], width: null, smAndDown: null }));
stubGlobalForFile("window", {
  history: { state: null },
  location: { search: "", origin: "http://mercbot.test" },
  navigator: { maxTouchPoints: 0, userAgent: "" },
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  localStorage: { getItem: () => null, setItem: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {}
});
stubGlobalForFile("CSS", { supports: () => false, escape: (text) => text });
vi.mock("vue-router", () => ({
  useRoute: () => calls.route,
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}));
vi.mock("vuetify", async () => {
  const { ref: makeRef } = await import("vue");
  calls.width = makeRef(1280);
  calls.smAndDown = makeRef(false);
  return { useDisplay: () => ({ smAndDown: calls.smAndDown, width: calls.width }), useTheme: () => ({ current: makeRef({ dark: false, colors: {} }) }) };
});
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppTrail.js", () => ({ useAppTrail: () => ref([]) }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back to Apps"), leave: () => {} }) }));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/useTopAppBar.js", () => ({ useTopAppBar: () => ({ scrolled: ref(false), height: ref(64) }) }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppDetailsPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppBotChat.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    get: async (slug) => ({
      app: { id: slug, slug, name: "To-dos", kind: "app" },
      definition: {
        home: "todos",
        navigation: { items: [{ label: "To-dos", screen: "todos" }] },
        screens: {
          todos: {
            data: { rows: { from: "todos" } },
            content: [
              { type: "dialog", key: "add", title: "Add a to-do", content: [{ type: "form", table: "todos", fields: ["title"] }] },
              { type: "supporting", label: "Assigned to me", narrow: "below", content: [{ type: "text", text: "Nothing is assigned to you." }] }
            ]
          }
        }
      },
      tables: [{ id: "1", key: "todos", fields: [{ key: "title", type: "text", label: "Title" }] }],
      version: { draft: false }
    }),
    query: async (slug, body) => {
      calls.queries.push(`${slug}:${body.screen}`);
      return { records: [] };
    }
  }
}));

const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");

it("keeps the screen on show, and its open add form, as the window crosses a phone's width and back", async () => {
  calls.route = reactive({ params: { workspaceSlug: "home", slug: "todos", path: [] }, query: {}, fullPath: "/w/home/apps/todos", path: "/w/home/apps/todos" });
  const frame = bareMount(AppFrame);
  await promiseSteps();
  const shown = frame.setup.runtime;
  shown.dialogs["dialog:add"] = true;
  const drawn = frame.setup.runs;
  calls.queries.length = 0;
  calls.width.value = 390;
  calls.smAndDown.value = true;
  await promiseSteps();
  calls.width.value = 1280;
  calls.smAndDown.value = false;
  await promiseSteps();
  expect([frame.setup.runtime === shown, frame.setup.runs, shown.dialogs["dialog:add"], calls.queries]).toEqual([true, drawn, true, []]);
  frame.unmount();
});
