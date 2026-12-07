import { computed, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOnboarding } from "../../src/components/mercbot/useOnboarding.js";
import { bareMount } from "./bareMount.js";

// When the welcome chat asks for a name (its ask-name step), the caret goes into the message box, so the person can
// type one. The chat goes on behind whatever covers it (a dialog, a screen over the home), and its step can arrive while
// the person is typing in that: the keyboard stays where they are. There's no DOM here: the page's focus is a stand-in
// document's, and the fields are stand-in elements.
const page = { activeElement: null, body: { name: "body", closest: () => null } };

/** A stand-in element with focus; `inOverlay` if it's inside a dialog or menu over the chat, `field` if it takes typing. */
const element = (name, { inOverlay = false, field = false } = {}) => ({
  name,
  tagName: field ? "INPUT" : "BUTTON",
  isContentEditable: false,
  closest: () => (inOverlay ? { name: "overlay" } : null)
});

beforeEach(() => {
  page.activeElement = page.body;
  vi.stubGlobal("document", page);
});
afterEach(() => vi.unstubAllGlobals());

/** The welcome chat opened at its ask-name step with `focused` holding the keyboard; answers how often the caret moved. */
async function askName(focused) {
  page.activeElement = focused;
  const chat = ref({ id: "4", onboardingStep: "ask-name", archivedAt: null });
  const store = { loadMessages: async () => {}, appendMessages() {}, updateChat() {} };
  const focusComposer = vi.fn();
  const mounted = bareMount({
    setup: () => useOnboarding({ currentChat: computed(() => chat.value), store, focusComposer, reportFailure() {} }),
    render: () => null
  });
  await nextTick();
  mounted.unmount();
  return focusComposer.mock.calls.length;
}

describe("the welcome chat asking for a name", () => {
  it("puts the caret in the message box when nothing else has the keyboard", async () => {
    expect(await askName(page.body)).toBe(1);
  });

  it("puts the caret in the message box from one of the chat's own buttons", async () => {
    expect(await askName(element("Reply"))).toBe(1);
  });

  it("leaves the keyboard in a field of a dialog over the chat", async () => {
    expect(await askName(element("Home name", { inOverlay: true, field: true }))).toBe(0);
  });

  it("leaves the keyboard on a dialog's button over the chat", async () => {
    expect(await askName(element("Continue", { inOverlay: true }))).toBe(0);
  });

  it("leaves the keyboard in another field on the page", async () => {
    expect(await askName(element("Find in chat", { field: true }))).toBe(0);
  });
});
