import { defineComponent } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { useLiveData } from "../../src/components/apps/useLiveData.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";

// A running screen kept current by the home's table changes (D-55), on a page with one change stream however many
// screens show: a change is read again a second after it's heard, the pause gathering what follows; a stream that dropped
// and opened again (its server went away, D-19) has the screen read everything, as it may have missed some; and the
// page's screens share one stream, closed after the last of them. The browser's EventSource is a stand-in (JSKIT's
// openEventStream opens it again a second after a drop); the clock is the test's.
const reads = [];
// The screens mounted, each unmounted after its test, as the stream is the page's: one a test left open would be the next
// test's.
const views = [];

beforeEach(() => {
  vi.useFakeTimers();
  FakeEvents.opened.length = 0;
  reads.length = 0;
  vi.stubGlobal("EventSource", FakeEvents);
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("document", { hidden: false, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => {
  for (const view of views.splice(0)) view.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A screen on the page, named `name`, noting what it reads again. */
function screenOn(name) {
  const screen = { reloadChanged: (tables) => reads.push([name, tables]), loadAll: (options) => reads.push([name, "all", options]) };
  const view = bareMount(defineComponent({ setup: () => (useLiveData(screen), () => null) }));
  views.push(view);
  return view;
}
/** A screen closed by the test itself. */
function close(view) {
  views.splice(views.indexOf(view), 1);
  view.unmount();
}

describe("a visible screen hearing a table change", () => {
  it("reads the changed tables again once, a second after the first change it heard", async () => {
    screenOn("list");
    await streamsOpened();
    const [stream] = FakeEvents.opened;
    await stream.send("open", {});
    await stream.send("data", { tables: ["contacts"] });
    await vi.advanceTimersByTimeAsync(500);
    await stream.send("data", { tables: ["notes"] });
    await vi.advanceTimersByTimeAsync(499);
    expect(reads).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(reads).toEqual([["list", ["contacts", "notes"]]]);
  });
});

describe("a screen whose change stream dropped", () => {
  it("reads everything again, quietly, once the stream has opened again", async () => {
    screenOn("list");
    await streamsOpened();
    await FakeEvents.opened[0].send("open", {});
    await FakeEvents.opened[0].send("error", {});
    await vi.advanceTimersByTimeAsync(1000);
    await streamsOpened();
    expect(FakeEvents.opened.length).toBe(2);
    await FakeEvents.opened[1].send("open", {});
    await vi.advanceTimersByTimeAsync(1000);
    expect(reads).toEqual([["list", "all", { quiet: true }]]);
  });
});

describe("the page's screens", () => {
  it("share one stream, each hearing its changes, closed only after the last of them", async () => {
    const closed = [];
    vi.stubGlobal("EventSource", class extends FakeEvents {
      close() {
        closed.push(this.url);
      }
    });
    const list = screenOn("list");
    const detail = screenOn("detail");
    await streamsOpened();
    expect(FakeEvents.opened.length).toBe(1);
    await FakeEvents.opened[0].send("data", { tables: ["contacts"] });
    await vi.advanceTimersByTimeAsync(1000);
    expect(reads).toEqual([["list", ["contacts"]], ["detail", ["contacts"]]]);
    close(list);
    expect(closed).toEqual([]);
    close(detail);
    expect(closed).toEqual([FakeEvents.opened[0].url]);
  });
});
