import { effectScope, reactive, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePinnedApps } from "../../src/components/apps/usePinnedApps.js";
import { nextTurn } from "./settle.js";

// The sidebar draws an app's row again only when what the row shows changed (Speed pass, M1-1): MercbotChatList memoises
// each row on the row itself (v-memo="[app]"), so the section hands it the same row while nothing of it changed: opening
// another chat, or the person's chats read again, draws no app row; the app opened draws its own row and the one it
// leaves. The route is a reactive stand-in the test moves; the apps routes answer three live apps.

const route = vi.hoisted(() => ({ current: null }));
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("vue-router", () => ({ useRoute: () => route.current, useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("../../src/components/apps/appsApi.js", () => {
  const live = (id, name) => ({ id, slug: name.toLowerCase(), name, icon: "event", color: "#335599", picture: null, kind: "app", liveVersionId: "1" });
  return { appsApi: { list: async () => ({ apps: [live("a1", "Calendar"), live("a2", "Contacts"), live("a3", "Todos")], pins: [], canManage: true }) } };
});

describe("the sidebar's app rows", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    route.current = reactive({ params: { workspaceSlug: "casa" }, path: "/w/casa", query: { chat: "1" } });
  });

  it("are the same rows after another chat opens and the person's chats are read again, so none is drawn again", async () => {
    const chats = ref([]);
    const scope = effectScope();
    const { pinned } = scope.run(() => usePinnedApps({ appChats: () => chats.value }));
    await nextTurn();
    const before = pinned.value;
    expect(before.map((row) => row.name)).toEqual(["Calendar", "Contacts", "Todos"]);
    route.current.query = { chat: "2" };
    chats.value = [];
    expect(pinned.value.map((row, at) => row === before[at])).toEqual([true, true, true]);
    scope.stop();
  });

  it("are new for the app opened alone, the other rows kept", async () => {
    const scope = effectScope();
    const { pinned } = scope.run(() => usePinnedApps({ appChats: () => [] }));
    await nextTurn();
    const before = pinned.value;
    route.current.path = "/w/casa/apps/contacts";
    expect(pinned.value.map((row) => [row.name, row.selected, row === before.find((was) => was.id === row.id)])).toEqual([
      ["Calendar", false, true],
      ["Contacts", true, false],
      ["Todos", false, true]
    ]);
    scope.stop();
  });
});
