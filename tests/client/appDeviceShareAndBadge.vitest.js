import { afterEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount, bareMountChild } from "./bareMount.js";
import { nextTurn, promiseSteps } from "./settle.js";

// Mercbot as an app on this device (D-133): a share no longer kept says so and opens no picker; a chat chosen for a share
// that doesn't open brings the picker back with the share, and puts it in no other chat's message box (sharedIn.js
// waitForChat's own wait, on a moved clock); and the app's icon counts the chats with news the person hasn't muted. The
// address the app opened at is the test's; the service worker's storage and the device's badge are stand-ins.
const opening = vi.hoisted(() => ({ query: {} }));
vi.mock("vue-router", async () => {
  const { reactive: made } = await import("vue");
  return { useRoute: () => made({ query: { ...opening.query } }), useRouter: () => ({ replace: () => {}, push: () => {} }) };
});
vi.mock("../../src/components/mercbot/MercbotNotifyNudge.vue", () => ({ default: { render: () => null } }));
const { default: MercbotAppDevice } = await import("../../src/components/mercbot/MercbotAppDevice.vue");

/** The service worker's storage holding `meta` under each key's address, or nothing. */
const storage = (meta = null) => ({
  open: async () => ({
    match: async (address) => (meta && address.endsWith("/meta") ? { json: async () => meta } : undefined),
    keys: async () => [],
    delete: async () => true
  })
});
const device = (props = {}) => bareMount(MercbotAppDevice, {
  newChat: () => {}, chats: [], selectChat: () => {}, openChatId: () => null, attach: () => {}, ...props
});

afterEach(() => {
  opening.query = {};
  vi.useRealTimers();
});

describe("a share that's no longer kept", () => {
  it("says it's gone, and opens no picker", async () => {
    vi.stubGlobal("caches", storage());
    opening.query = { go: "share", key: "abcd" };
    const said = [];
    const shown = device({ onFailure: (error) => said.push(error.said) });
    await nextTurn();
    const picker = shown.setup.shared;
    shown.unmount();
    expect([said, picker]).toEqual([["What you shared is no longer here. Share it again from the other app."], null]);
  });

  it("opens the picker with what was shared while it's kept", async () => {
    // Kept as the service worker keeps it, with when it came (src/public/sw.js): within its hour.
    vi.stubGlobal("caches", storage({ text: "A link", files: [], at: Date.now() }));
    opening.query = { go: "share", key: "abcd" };
    const said = [];
    const shown = device({ onFailure: (error) => said.push(error.said) });
    await nextTurn();
    const summary = shown.setup.sharedSummary;
    shown.unmount();
    expect([said, summary]).toEqual([[], "A link"]);
  });
});

describe("a chat chosen for a share", () => {
  const SHARE = { text: "A link", files: [] };

  it("brings the picker back with the share and says so when the chat doesn't open, putting it in no message box", async () => {
    vi.useFakeTimers();
    const said = [];
    const chosen = [];
    const attached = [];
    const shown = device({ selectChat: (id) => chosen.push(id), openChatId: () => "1", attach: (payload) => attached.push(payload), onFailure: (error) => said.push(error.said) });
    shown.setup.shared = SHARE;
    const sending = shown.setup.sendTo("9");
    const whileWaiting = shown.setup.shared;
    await vi.advanceTimersByTimeAsync(2050);
    await sending;
    const after = [shown.setup.shared, shown.setup.sharedSummary];
    shown.unmount();
    expect([chosen, whileWaiting, said, after, attached]).toEqual([["9"], null, ["That chat didn't open. Choose it again."], [SHARE, "A link"], []]);
  });

  it("puts the share in the chat's message box once it's the chat open", async () => {
    vi.useFakeTimers();
    let open = "1";
    const attached = [];
    const shown = device({ selectChat: (id) => { open = id; }, openChatId: () => open, attach: (payload) => attached.push(payload) });
    shown.setup.shared = SHARE;
    await shown.setup.sendTo("9");
    shown.unmount();
    expect(attached).toEqual([SHARE]);
  });
});

describe("the app's icon badge", () => {
  const chat = (id, more) => ({ id, kind: "public", title: `Room ${id}`, people: [], bots: [], archivedAt: null, unread: false, muted: false, ...more });

  it("counts the chats with news the person hasn't muted, and clears once none is left", async () => {
    const badge = [];
    vi.stubGlobal("navigator", {
      setAppBadge: async (count) => { badge.push(["set", count]); },
      clearAppBadge: async () => { badge.push(["clear"]); }
    });
    const props = reactive({
      newChat: () => {}, selectChat: () => {}, openChatId: () => null, attach: () => {},
      chats: [chat("1", { unread: true }), chat("2", { unread: true, muted: true }), chat("3")]
    });
    const shown = bareMountChild(MercbotAppDevice, () => props);
    const counted = [...badge];
    props.chats = [chat("1"), chat("2", { unread: true, muted: true }), chat("3")];
    await promiseSteps();
    shown.unmount();
    expect([counted, badge]).toEqual([[["set", 1]], [["set", 1], ["clear"]]]);
  });
});
