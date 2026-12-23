import { effectScope } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOpenApps } from "../../src/components/apps/useOpenApps.js";
import { usePinnedApps } from "../../src/components/apps/usePinnedApps.js";
import { nextTurn } from "./settle.js";

// The sidebar reads the home's apps, and the bar keeps only the open apps the home has (D-202). A read takes time: an
// app made and opened while it ran isn't in its answer, and stays open all the same. The apps routes are a stand-in
// answering when the test says; the clock is the test's.

const reads = vi.hoisted(() => []);
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "casa" }, path: "/w/casa" }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/casa${path}` }) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: { list: () => new Promise((resolve) => reads.push((slugs) => resolve({ apps: slugs.map((slug) => ({ id: slug, slug, name: slug, liveVersionId: "1" })), pins: [] }))) }
}));

const app = (slug) => ({ slug, name: slug });
// The read's answer taken in (Date alone is the test's, so a real timer still runs).
const openSlugs = () => useOpenApps("casa").state.apps.map((each) => each.slug);

describe("the sidebar's read of the home's apps", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1000);
    reads.length = 0;
    const bar = useOpenApps("casa");
    for (const slug of [...openSlugs()]) bar.close(slug);
  });
  // Each sidebar's scope stopped as its test ends, so none stays subscribed to the bar in the next test.
  const scopes = [];
  /** usePinnedApps run in a scope of its own, stopped as the test ends. */
  const sidebarOf = () => {
    const scope = effectScope();
    scopes.push(scope);
    return scope.run(() => usePinnedApps({ appChats: () => [] }));
  };
  afterEach(() => {
    for (const scope of scopes.splice(0)) scope.stop();
    vi.useRealTimers();
  });

  it("leaves open an app opened while it ran, which its answer doesn't have", async () => {
    useOpenApps("casa").open(app("crm"));
    vi.setSystemTime(2000);
    sidebarOf();
    vi.setSystemTime(3000);
    useOpenApps("casa").open(app("trips"));
    reads[0](["crm"]);
    await nextTurn();
    expect(openSlugs()).toEqual(["crm", "trips"]);
    expect(useOpenApps("casa").state.active).toBe("trips");
  });

  it("closes an app opened before it started that its answer doesn't have", async () => {
    useOpenApps("casa").open(app("crm"));
    useOpenApps("casa").open(app("gone"));
    vi.setSystemTime(2000);
    sidebarOf();
    reads[0](["crm"]);
    await nextTurn();
    expect(openSlugs()).toEqual(["crm"]);
    expect(useOpenApps("casa").state.active).toBe("");
  });

  it("shows the newest read's apps when an older read answers after it", async () => {
    const sidebar = sidebarOf();
    await nextTurn();
    sidebar.retry();
    reads[1](["crm", "trips"]);
    await nextTurn();
    reads[0](["crm"]);
    await nextTurn();
    expect(sidebar.pinned.value.map((row) => row.slug)).toEqual(["crm", "trips"]);
  });
});
