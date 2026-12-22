import { defineComponent, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { streamsOpened } from "./fakeEvents.js";

// Apps kept open (D-185, D-202) each run in a frame of the home's page, one shown and the rest hidden; every frame hears
// the home's table changes (D-55). A hidden one re-reads nothing, and catches up with what changed as it shows again
// (Speed pass, A-2): the page tells each frame whether it shows (useAppFrames, as it changes and as the frame says it's
// ready), the frame hands that to useLiveData (AppFrame.vue), which holds the re-reads while hidden. The change stream,
// the frames' windows and the page are stand-ins; the clock is the test's.
const ORIGIN = "http://mercbot.test";

// The page reads the home's apps as a kept app shows again (useAppFrames, D-202 2026-12-07): not here, where no frame
// says which version it loaded, so the client and its globals stay out.
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { list: vi.fn() } }));

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
});

// What the part imports (JSKIT http-web's client, with its components and Vuetify) takes most of a second to load the
// first time: loaded once with the file, so each test times only its own work (the later ones load it again, after
// vi.resetModules, in a few milliseconds).
await import("../../src/components/apps/useLiveData.js");

describe("a kept-open app hidden behind another", () => {
  it("re-reads nothing of a change while hidden, and the changed table once as it shows", async () => {
    vi.useFakeTimers();
    const streams = [];
    vi.stubGlobal("EventSource", class {
      constructor() {
        this.handlers = {};
        streams.push(this);
      }
      addEventListener(type, handler) {
        this.handlers[type] = handler;
      }
      removeEventListener() {}
      close() {}
    });
    // Loaded with the page's own globals (what it imports reads the window as it loads: Vuetify, its navigator), the
    // window and the page as the part listens to them, stood in after.
    const { useLiveData } = await import("../../src/components/apps/useLiveData.js");
    vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
    vi.stubGlobal("document", { hidden: false, addEventListener() {}, removeEventListener() {} });
    const reads = [];
    const screen = { reloadChanged: (tables) => reads.push(tables), loadAll: () => reads.push("all") };
    const shown = ref(false);
    const view = bareMount(defineComponent({ setup: () => (useLiveData(screen, () => shown.value), () => null) }));
    await streamsOpened();
    streams[0].handlers.data({ data: JSON.stringify({ tables: ["contacts"] }) });
    await vi.advanceTimersByTimeAsync(60000);
    expect(reads).toEqual([]);
    shown.value = true;
    await nextTick();
    expect(reads).toEqual([["contacts"]]);
    view.unmount();
  });

  // Coming back to the tab fires both the window's focus and the page's visibilitychange: the screen reads everything
  // again once for the two (one request a query, not two), and again when it comes back another time.
  it("reads everything once as the person comes back to the tab, though both focus and visibilitychange say so", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("EventSource", class {
      addEventListener() {}
      removeEventListener() {}
      close() {}
    });
    // Loaded with the page's own globals; the window and the page as the part listens to them, stood in after.
    const { useLiveData } = await import("../../src/components/apps/useLiveData.js");
    const heard = {};
    const listen = (type, handler) => { (heard[type] ||= []).push(handler); };
    vi.stubGlobal("window", { addEventListener: listen, removeEventListener() {} });
    vi.stubGlobal("document", { hidden: false, addEventListener: listen, removeEventListener() {} });
    const reads = [];
    const screen = { reloadChanged: (tables) => reads.push(tables), loadAll: () => reads.push("all") };
    const view = bareMount(defineComponent({ setup: () => (useLiveData(screen), () => null) }));
    await streamsOpened();
    const comeBack = () => ["visibilitychange", "focus"].forEach((type) => heard[type].forEach((handler) => handler()));
    comeBack();
    expect(reads).toEqual(["all"]);
    await vi.advanceTimersByTimeAsync(60000);
    comeBack();
    expect(reads).toEqual(["all", "all"]);
    view.unmount();
  });

  it("is told by the page whether it shows: as it says it's ready, and as the app on show changes", async () => {
    let hear = null;
    vi.stubGlobal("window", { location: { origin: ORIGIN }, addEventListener: (_type, handler) => { hear = handler; }, removeEventListener() {} });
    const { useAppFrames } = await import("../../src/components/apps/useAppFrames.js");
    const told = [];
    const frames = Object.fromEntries(["crm", "notes"].map((slug) => [slug, { contentWindow: { postMessage: (message, origin) => told.push([slug, message.shown, message.source, origin]) } }]));
    const active = ref("crm");
    const apps = [{ slug: "crm", path: "/apps/crm" }, { slug: "notes", path: "/apps/notes" }];
    const page = bareMount(defineComponent({
      setup: () => {
        const { keepFrame } = useAppFrames({ apps, live: ["crm", "notes"], homeBase: "/w/you" }, { on: "layer", emit: () => {}, shown: (slug) => slug === active.value });
        keepFrame("crm")(frames.crm);
        keepFrame("notes")(frames.notes);
        return () => null;
      }
    }));
    hear({ origin: ORIGIN, source: frames.notes.contentWindow, data: { source: "mercbot-app", action: "ready" } });
    expect(told).toEqual([["notes", false, "mercbot-page", ORIGIN]]);
    active.value = "notes";
    await nextTick();
    expect(told.slice(1)).toEqual([["crm", false, "mercbot-page", ORIGIN], ["notes", true, "mercbot-page", ORIGIN]]);
    page.unmount();
  });
});
