import { defineComponent, nextTick, reactive, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An app kept open in the bar takes its app's new live version (D-202, amended 2026-12-07): the page hears the home's
// news that an app has one (`mercbot:app-updated`, appsNotices.js) and tells that app's frame, which said which version
// it loaded (useAppFrames.js). The frame (appUpdates.js, AppFrame.vue) reloads in place when it shows and nothing is
// being typed, offers Reload when something is, and, hidden with nothing typed, has the page let it go, so it loads
// afresh as it shows. A frame shown again whose news never came is told after the page reads the home's apps. The
// page's window, the frames' windows and the apps' list are stand-ins.
const ORIGIN = "http://mercbot.test";

vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { list: vi.fn() }, errorText: (_error, fallback) => fallback }));

afterEach(() => {
  vi.resetModules();
});

/** A window that keeps what listens to it, by event type; `parent` the frame's page, when it's a frame. */
function standInWindow(parent = null) {
  const heard = {};
  const view = {
    location: { origin: ORIGIN },
    addEventListener: (type, handler) => { (heard[type] ||= []).push(handler); },
    removeEventListener: (type, handler) => { heard[type] = (heard[type] || []).filter((each) => each !== handler); },
    dispatch: (type, event) => (heard[type] || []).forEach((handler) => handler(event))
  };
  view.parent = parent || view;
  return view;
}

/** The home's page with Contacts (crm) and Notes kept open, `active` on show (or the slugs `shows` says), each frame's
 * messages kept. */
async function pageWithTwoApps(active, shows = (slug) => slug === active.value) {
  const view = standInWindow();
  vi.stubGlobal("window", view);
  const { useAppFrames } = await import("../../src/components/apps/useAppFrames.js");
  const told = { crm: [], notes: [] };
  const frames = Object.fromEntries(Object.keys(told).map((slug) => [slug, { contentWindow: { postMessage: (message) => told[slug].push(message) } }]));
  const apps = reactive([{ slug: "crm", path: "/apps/crm", usedAt: 1 }, { slug: "notes", path: "/apps/notes", usedAt: 2 }]);
  let made = null;
  const page = bareMount(defineComponent({
    setup: () => {
      made = useAppFrames({ apps, live: ["crm", "notes"], homeBase: "/w/you" }, { on: "layer", emit: () => {}, shown: shows });
      made.keepFrame("crm")(frames.crm);
      made.keepFrame("notes")(frames.notes);
      return () => null;
    }
  }));
  const fromFrame = (slug, data) => view.dispatch("message", { origin: ORIGIN, source: frames[slug].contentWindow, data: { source: "mercbot-app", ...data } });
  const news = (detail) => view.dispatch("mercbot:app-updated", { detail });
  const updates = (slug) => told[slug].filter((message) => message.action === "updated");
  return { apps, made, page, fromFrame, news, updates };
}

describe("the page with apps kept open", () => {
  it("lets a hidden app's frame go when its app has a new live version, and makes it again as the app shows", async () => {
    const active = ref("notes");
    const { apps, made, page, fromFrame, news, updates } = await pageWithTwoApps(active);
    fromFrame("crm", { action: "version", liveVersionId: "11" });
    news({ slug: "crm", liveVersionId: "12" });
    expect(updates("crm")).toEqual([{ source: "mercbot-page", action: "updated", liveVersionId: "12" }]);
    // Hidden, with nothing typed, the frame says so (appUpdates.js), and the page lets it go.
    fromFrame("crm", { action: "stale" });
    expect(made.framed.value.map((app) => app.slug)).toEqual(["notes"]);
    // Shown again (useOpenApps' show: its last use now), it's made again, at its last screen.
    active.value = "crm";
    apps[0].usedAt = 3;
    await nextTick();
    expect(made.sources.crm).toBe("/w/you/apps/crm?in=panel&on=layer");
    page.unmount();
  });

  it("keeps a hidden app's frame it let go gone while the open apps change and the app stays hidden", async () => {
    const active = ref("notes");
    const { apps, made, page, fromFrame, news } = await pageWithTwoApps(active);
    fromFrame("crm", { action: "version", liveVersionId: "11" });
    news({ slug: "crm", liveVersionId: "12" });
    fromFrame("crm", { action: "stale" });
    // The home's apps read again after the same news (usePinnedApps' keepKnown): the open apps change, crm still hidden.
    apps.splice(0, apps.length, ...apps.map((app) => ({ ...app })));
    apps[1].usedAt = 4;
    await nextTick();
    expect([made.framed.value.map((app) => app.slug), made.sources.crm]).toEqual([["notes"], undefined]);
    page.unmount();
  });

  it("tells an app's frame nothing of a live version it already loaded, or while it shows a draft", async () => {
    const active = ref("crm");
    const { page, fromFrame, news, updates } = await pageWithTwoApps(active);
    fromFrame("crm", { action: "version", liveVersionId: "12" });
    fromFrame("notes", { action: "version", liveVersionId: null });
    news({ slug: "crm", liveVersionId: "12" });
    news({ slug: "notes", liveVersionId: "30" });
    expect([updates("crm"), updates("notes")]).toEqual([[], []]);
    page.unmount();
  });

  it("tells a frame that loaded the version before the one its news named, once it says which it loaded", async () => {
    const active = ref("crm");
    const { page, fromFrame, news, updates } = await pageWithTwoApps(active);
    news({ slug: "crm", liveVersionId: "12" });
    fromFrame("crm", { action: "version", liveVersionId: "11" });
    expect(updates("crm")).toEqual([{ source: "mercbot-page", action: "updated", liveVersionId: "12" }]);
    page.unmount();
  });

  it("reads the home's apps as a kept app shows again, and tells its frame of the live version it missed", async () => {
    const active = ref("notes");
    const { page, fromFrame, updates } = await pageWithTwoApps(active);
    const { appsApi } = await import("../../src/components/apps/appsApi.js");
    appsApi.list.mockResolvedValue({ apps: [{ slug: "crm", liveVersionId: "12" }, { slug: "notes", liveVersionId: "30" }], pins: [] });
    fromFrame("crm", { action: "version", liveVersionId: "11" });
    active.value = "crm";
    await nextTick();
    await vi.waitFor(() => expect(updates("crm")).toEqual([{ source: "mercbot-page", action: "updated", liveVersionId: "12" }]));
    expect(appsApi.list).toHaveBeenCalledTimes(1);
    page.unmount();
  });

  it("reads the home's apps once for kept apps shown again together, and tells each frame of the live version it missed", async () => {
    const showing = ref([]);
    const { page, fromFrame, updates } = await pageWithTwoApps(null, (slug) => showing.value.includes(slug));
    const { appsApi } = await import("../../src/components/apps/appsApi.js");
    appsApi.list.mockResolvedValue({ apps: [{ slug: "crm", liveVersionId: "12" }, { slug: "notes", liveVersionId: "31" }], pins: [] });
    fromFrame("crm", { action: "version", liveVersionId: "11" });
    fromFrame("notes", { action: "version", liveVersionId: "30" });
    showing.value = ["crm", "notes"];
    await nextTick();
    await vi.waitFor(() => expect([updates("crm"), updates("notes")]).toEqual([
      [{ source: "mercbot-page", action: "updated", liveVersionId: "12" }],
      [{ source: "mercbot-page", action: "updated", liveVersionId: "31" }]
    ]));
    expect(appsApi.list).toHaveBeenCalledTimes(1);
    page.unmount();
  });
});

/** An app's page in a frame of the home's page, hearing of new versions; `loaded` its live version, `busy`, `shown`. */
async function frameOfApp({ loaded = "11", busy = false, shown = true } = {}) {
  const toPage = [];
  const parent = { postMessage: (message, origin) => toPage.push([message, origin]) };
  const view = standInWindow(parent);
  vi.stubGlobal("window", view);
  const { useNewVersions } = await import("../../src/components/apps/appUpdates.js");
  const reload = vi.fn();
  let made = null;
  const frame = bareMount(defineComponent({
    setup: () => {
      made = useNewVersions({ embed: { mode: "panel", slug: "crm" }, loadedVersion: () => loaded, busy: () => busy, shown: () => shown, reload });
      return () => null;
    }
  }));
  const fromPage = (liveVersionId) => view.dispatch("message", { origin: ORIGIN, source: parent, data: { source: "mercbot-page", action: "updated", liveVersionId } });
  const said = () => toPage.map(([message]) => message);
  return { made, frame, reload, fromPage, said };
}

describe("an app kept open, told its app has a new live version", () => {
  it("says which live version it loaded to the page around it", async () => {
    const { frame, said } = await frameOfApp();
    expect(said()).toEqual([{ source: "mercbot-app", action: "version", slug: "crm", liveVersionId: "11" }]);
    frame.unmount();
  });

  it("reloads in place when it shows and nothing is being typed", async () => {
    const { made, frame, reload, fromPage } = await frameOfApp();
    fromPage("12");
    expect([reload.mock.calls.length, made.updated.value]).toEqual([1, false]);
    frame.unmount();
  });

  it("keeps what is being typed and offers Reload, which reloads", async () => {
    const { made, frame, reload, fromPage } = await frameOfApp({ busy: true });
    fromPage("12");
    expect([reload.mock.calls.length, made.updated.value]).toEqual([0, true]);
    made.reloadNow();
    expect([reload.mock.calls.length, made.updated.value]).toEqual([1, false]);
    frame.unmount();
  });

  it("hidden with nothing typed, tells the page to let its frame go", async () => {
    const { frame, reload, fromPage, said } = await frameOfApp({ shown: false });
    fromPage("12");
    expect([reload.mock.calls.length, said().at(-1)]).toEqual([0, { source: "mercbot-app", action: "stale", slug: "crm" }]);
    frame.unmount();
  });

  it("does nothing when it already has that version, or previews a draft", async () => {
    const live = await frameOfApp({ loaded: "12" });
    live.fromPage("12");
    const draft = await frameOfApp({ loaded: null });
    draft.fromPage("12");
    expect([live.reload.mock.calls.length, live.made.updated.value, draft.reload.mock.calls.length, draft.made.updated.value]).toEqual([0, false, 0, false]);
    live.frame.unmount();
    draft.frame.unmount();
  });
});

describe("whether a screen has something being typed", () => {
  const formOf = (unsaved) => () => ({ fields: [{ key: "title", unsaved }] });
  it("is busy with a form's unsaved text, or an open dialog", async () => {
    const { busyOn } = await import("../../src/components/apps/appUpdates.js");
    const typed = { forms: new Map([["main.0", formOf(true)]]), dialogs: {} };
    const dialog = { forms: new Map(), dialogs: { "dialog:adding": true } };
    expect([busyOn([typed]), busyOn([null, dialog])]).toEqual([true, true]);
  });

  it("is not busy with a form as it was saved, a closed dialog or a tab chosen", async () => {
    const { busyOn } = await import("../../src/components/apps/appUpdates.js");
    const calm = { forms: new Map([["main.0", formOf(false)]]), dialogs: { "dialog:adding": false, "main.2": 1 } };
    expect(busyOn([calm, null])).toBe(false);
  });
});
