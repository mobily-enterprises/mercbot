import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// The home the person used last on this device (D-36): a home's gate remembers it once the home is theirs, and
// Mercbot's main address goes there, or to their first home when the one remembered isn't theirs any more. Where the
// browser keeps nothing (private browsing), the main address still opens the first home. The homes route, the router
// and the shell's navigation are stand-ins; the browser's storage is a stand-in that holds what it was given.
const stand = vi.hoisted(() => ({ homes: [], replaced: [] }));
vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { workspaceSlug: "bruni" }, query: {} }),
  useRouter: () => ({ replace: (to) => stand.replaced.push(to) }),
  RouterView: { render: () => null }
}));
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { params } = {}) => (params?.workspaceSlug ? `/w/${params.workspaceSlug}${path === "/" ? "" : path}` : path) })
}));
// The person said where they are (countryAsk.vitest.js asks those who haven't).
vi.mock("../../src/components/mercbot/countryStep.js", () => ({ readCountry: async () => "AU" }));
vi.mock("@jskit-ai/shell-web/client/navigation/useShellNavigation", () => ({
  useShellNavigation: () => ({ canGoUp: { value: false }, up: () => {} }),
  useShellNavigationRuntime: () => ({ pageClose: { value: null } })
}));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ homes: { value: stand.homes }, load: async () => stand.homes }) }));
const { default: StartPage } = await import("../../src/pages/index.vue");
const { default: HomeGate } = await import("../../src/pages/w/[workspaceSlug].vue");

const ROSSI = { id: "1", slug: "rossi", name: "Rossi family" };
const BRUNI = { id: "2", slug: "bruni", name: "Bruni" };

/** The browser's storage, holding `kept`; with `refuses`, every read and write throws, as private browsing may. */
function storage(kept = {}, { refuses = false } = {}) {
  const held = new Map(Object.entries(kept));
  const refuse = () => { throw new Error("The storage is off."); };
  vi.stubGlobal("localStorage", {
    getItem: (key) => (refuses ? refuse() : held.get(key) ?? null),
    setItem: (key, value) => (refuses ? refuse() : held.set(key, String(value)))
  });
  return held;
}

/** Where the main address went, once it has read the homes. */
async function opened() {
  stand.replaced = [];
  const page = bareMount(StartPage);
  await nextTurn();
  page.unmount();
  return stand.replaced.map((to) => to.path);
}

afterEach(() => {
  stand.homes = [];
});

describe("the home used last", () => {
  it("is remembered by a home's gate once the home is the person's", async () => {
    vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
    const held = storage({ "mercbot.lastHome": "rossi" });
    stand.homes = [ROSSI, BRUNI];
    const gate = bareMount(HomeGate);
    await nextTurn();
    expect([gate.setup.state, held.get("mercbot.lastHome")]).toEqual(["ready", "bruni"]);
    gate.unmount();
  });

  it("is where the main address goes, else the person's first home", async () => {
    stand.homes = [ROSSI, BRUNI];
    storage({ "mercbot.lastHome": "bruni" });
    expect(await opened()).toEqual(["/w/bruni"]);
    storage({ "mercbot.lastHome": "gone" });
    expect(await opened()).toEqual(["/w/rossi"]);
    storage();
    expect(await opened()).toEqual(["/w/rossi"]);
  });

  it("is never needed: with the browser keeping nothing, the gate opens the home and the main address the first one", async () => {
    vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
    storage({}, { refuses: true });
    stand.homes = [ROSSI, BRUNI];
    const gate = bareMount(HomeGate);
    await nextTurn();
    expect(gate.setup.state).toBe("ready");
    gate.unmount();
    expect(await opened()).toEqual(["/w/rossi"]);
  });
});
