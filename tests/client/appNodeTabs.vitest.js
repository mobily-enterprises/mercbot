import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { elements, wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A screen's tabs part (AppNode.vue): its tabs by their titles, the chosen tab's parts under them, each drawn at its
// own place in the stored screen (`<path>/tabs/<tab>/content/<part>`, so Point and ask and its buttons find it), and
// the tab chosen kept by the screen (runtime.dialogs[path]) so it stays chosen as the screen redraws. (With none chosen
// yet, Vuetify's window chooses the first as it mounts in the browser, which a server render doesn't do.)
const TABS = {
  type: "tabs",
  tabs: [
    { title: "Open", content: [{ type: "text", value: "Open things" }] },
    { title: "Done", content: [{ type: "text", value: "Done things" }, { type: "text", value: "Cleared things" }] }
  ]
};

const screenRuntime = (dialogs = {}) => ({ dialogs: reactive(dialogs), loading: new Set(), evaluate: (setting) => setting });
const draw = (runtime) => renderedWithPresses(AppNode, { node: TABS, path: "content/2" }, { provide: { [APP_SCREEN_KEY]: runtime } });
const shownParts = (html) => elements(html, /data-app-type="text"/u).map((part) => [part["data-app-path"], part["data-app-label"]]);

describe("a screen's tabs", () => {
  it("shows every tab by its title", async () => {
    expect(wordsIn((await draw(screenRuntime())).html, /role="tab"/u)).toEqual(["Open", "Done"]);
  });

  it("shows the first tab's parts at their place when it is chosen", async () => {
    expect(shownParts((await draw(screenRuntime({ "content/2": 0 }))).html)).toEqual([["content/2/tabs/0/content/0", "Open things"]]);
  });

  it("choosing a tab keeps it chosen by the screen", async () => {
    const runtime = screenRuntime();
    pressOf((await draw(runtime)).drawn, "VTabs", undefined, "onUpdate:modelValue")(1);
    expect(runtime.dialogs).toEqual({ "content/2": 1 });
  });

  it("shows the chosen tab's parts at their place", async () => {
    expect(shownParts((await draw(screenRuntime({ "content/2": 1 }))).html)).toEqual([["content/2/tabs/1/content/0", "Done things"], ["content/2/tabs/1/content/1", "Cleared things"]]);
  });
});
