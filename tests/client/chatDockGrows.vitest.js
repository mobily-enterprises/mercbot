import { nextTick, ref, watch } from "vue";
import { afterEach, expect, it, vi } from "vitest";

// The message box grows as the person writes several lines (the owner, 10 Dec): the chat, following its newest message,
// goes to the bottom once the room under the last message has grown with it, so the working line stays above the box
// instead of under it. The browser's resize news and the page's render are stand-ins: the room under the last message
// follows the box's height on Vue's next render, as the panel's padding does.
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
const { useChatScroll } = await import("../../src/components/mercbot/useChatScroll.js");
afterEach(() => vi.unstubAllGlobals());

it("goes to the bottom after the room for a taller message box is there", async () => {
  let resized = null;
  vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
  vi.stubGlobal("ResizeObserver", class { constructor(run) { resized = run; } observe() {} disconnect() {} });
  const dock = ref({ offsetHeight: 96 });
  const tops = [];
  const element = { scrollHeight: 2096, scrollTop: 1496, clientHeight: 600, scrollTo: (options) => tops.push(options.top) };
  const scroll = useChatScroll({ scroller: ref(element), column: ref({}), dock, messages: () => [], status: () => "", me: () => "me" });
  watch(scroll.dockHeight, (height) => { element.scrollHeight = 2000 + height; });
  dock.value.offsetHeight = 160;
  resized();
  await nextTick();
  await nextTick();
  expect(tops.at(-1)).toBe(2160);
});
