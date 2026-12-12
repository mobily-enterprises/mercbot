import { reactive, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// A record screen whose record couldn't be read (D-138: its table is private; or the read failed) says so above its
// parts, as an app's form does, rather than showing its fields "Not set" with no word why; a read that failed offers
// Try again, which reads it again. A record an edit form shows is the form's to say. The address is the test's; each
// read of the record answers as the test says (`answers`, in turn).
const calls = vi.hoisted(() => ({ queries: [], answers: [], route: null, screen: null }));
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
vi.mock("vuetify", () => ({ useDisplay: () => ({ smAndDown: ref(false), width: ref(1400) }), useTheme: () => ({ current: ref({ dark: false, colors: {} }) }) }));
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
      app: { id: slug, slug, name: slug, kind: "app" },
      definition: { home: "person", screens: { person: calls.screen } },
      tables: [{ id: "t1", key: "contacts", label: "Contacts", fields: [{ id: "f1", key: "name", label: "Name", type: "text", options: {} }] }],
      version: { draft: false }
    }),
    query: async (slug, body) => {
      calls.queries.push(body.query);
      const answer = calls.answers.shift() || { record: { id: "4", name: "Ann" } };
      if (answer instanceof Error) throw answer;
      return answer;
    }
  }
}));

const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
const RECORD_SCREEN = { data: { contact: { record: "contacts", id: "=state.id" } }, content: [{ type: "field", record: "=data.contact", field: "name" }] };

/** The frame opened on the app's record screen, its reads answered as `answers` say. */
async function openWith(answers, screen = RECORD_SCREEN) {
  calls.route = reactive({ params: { workspaceSlug: "home", slug: "people", path: [] }, query: {}, fullPath: "/w/home/apps/people", path: "/w/home/apps/people" });
  Object.assign(calls, { queries: [], answers, screen });
  const frame = bareMount(AppFrame);
  await promiseSteps();
  return frame;
}

describe("a record screen whose record couldn't be read", () => {
  it("says it couldn't load, with Try again, which reads it again and the words go", async () => {
    const frame = await openWith([Object.assign(new Error("Request failed with status 503."), { status: 503 })]);
    expect(frame.setup.recordTrouble).toEqual([{ text: "This record couldn't load.", retry: ["contact"] }]);
    frame.setup.retryRecords(["contact"]);
    await promiseSteps();
    expect([calls.queries, frame.setup.recordTrouble]).toEqual([["contact", "contact"], []]);
    frame.unmount();
  });

  it("says a record of a private table isn't the person's to see, without Try again", async () => {
    const frame = await openWith([Object.assign(new Error("This table is private."), { status: 403 })]);
    expect(frame.setup.recordTrouble).toEqual([{ text: "This record isn't available to you: its table is private.", retry: [] }]);
    frame.unmount();
  });

  it("leaves a record an edit form shows to the form, which says so in its place", async () => {
    const screen = { ...RECORD_SCREEN, content: [{ type: "form", record: "=data.contact", fields: ["name"] }] };
    const frame = await openWith([Object.assign(new Error("Request failed with status 503."), { status: 503 })], screen);
    expect(frame.setup.recordTrouble).toEqual([]);
    frame.unmount();
  });

  it("says nothing when the record was read", async () => {
    const frame = await openWith([]);
    expect([calls.queries, frame.setup.recordTrouble]).toEqual([["contact"], []]);
    frame.unmount();
  });
});
