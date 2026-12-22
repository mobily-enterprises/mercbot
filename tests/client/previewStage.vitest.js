import { computed, effectScope, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A draft's preview on the stage (amazing mode, plan item 26; J3 steps 8 to 10): Have a look grows it out of its card;
// a bar over it says it's practice data, takes changes for the Builder in the chat the card is in, offers Stop while
// the Builder works there and Publish, asked once more; the Builder saving the draft again loads it in place with one
// shimmer; published, it shows the app live and an owner is asked whether it floats as a bubble for everyone. The
// shell's send, Stop and dock are stand-ins recording what they were asked, as are the server's answers.
const server = vi.hoisted(() => ({ asked: [], home: null, refusal: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    publish: async (slug) => {
      server.asked.push(["publish", slug]);
      if (server.refusal) throw server.refusal;
      return { number: 4 };
    },
    setPins: async (ids) => { server.asked.push(["setPins", ids]); }
  }
}));
vi.mock("../../src/components/apps/usePinnedApps.js", () => ({
  appsChanged: () => server.asked.push(["appsChanged"]),
  readApps: () => ({ asked: 1, answer: Promise.resolve(server.home) })
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { appPublished: async (chatId) => { server.asked.push(["appPublished", chatId]); } }
}));

const { NO_PREVIEW, PREVIEW_KEY, askedText, draftAddress, newestDraftCard, pinOffer, previewBar, previewOf, previewRefresh } = await import("../../src/components/mercbot/previewStage.js");
const { useDraftPreview } = await import("../../src/components/mercbot/useDraftPreview.js");
const { useAmazingStage } = await import("../../src/components/mercbot/useAmazingStage.js");
const { publishedDrafts } = await import("../../src/components/mercbot/draftArrival.js");
const { default: MercbotPreviewBar } = await import("../../src/components/mercbot/MercbotPreviewBar.vue");

const cardOf = (id, slug = "orders", extra = {}) => ({ id, kind: "app_draft", body: { slug, name: "Orders", summary: "A tracker", versionId: `v${id}` }, ...extra });
const IDLE = { working: false, mine: false, status: "" };

afterEach(() => {
  server.asked.length = 0;
  server.refusal = null;
  for (const slug of Object.keys(publishedDrafts)) delete publishedDrafts[slug];
});

describe("what a draft's preview is", () => {
  it("is the card's app, its chat and the card itself", () => {
    expect(previewOf(cardOf(31), 5)).toEqual({ slug: "orders", name: "Orders", chatId: "5", cardId: "31", versionId: "v31", published: null });
  });

  it("loads again from a newer card for its app in its chat, never from its own, another app's, one still sending, or once published", () => {
    const preview = previewOf(cardOf(31), 5);
    const messages = [cardOf(31), { id: 32, kind: "text", body: { text: "Done" } }, cardOf(33), cardOf(34, "stock"), cardOf(35, "orders", { pending: true })];
    expect([
      newestDraftCard(messages, "orders").id,
      previewRefresh(preview, messages)?.id,
      previewRefresh(preview, messages.slice(0, 2)),
      previewRefresh({ ...preview, published: 4 }, messages)
    ]).toEqual([33, 33, null, null]);
  });

  it("asks an owner or admin to keep it as a bubble only when it isn't one of the home's pins yet", () => {
    const apps = [{ id: 7, slug: "orders" }];
    expect([
      pinOffer({ canManage: true, pins: [3], apps }, "orders"),
      pinOffer({ canManage: true, pins: [3, 7], apps }, "orders"),
      pinOffer({ canManage: false, pins: [], apps }, "orders"),
      pinOffer({ canManage: true, pins: [], apps }, "stock")
    ]).toEqual([{ id: "7", pins: ["3"] }, null, null, null]);
  });
});

describe("the bar over a draft's preview", () => {
  const preview = previewOf(cardOf(31), 5);

  it("shows only over the preview's own app", () => {
    expect([previewBar({ preview, shown: "stock", here: "5", light: IDLE }).show, previewBar({ preview: null, shown: "orders", here: "5", light: IDLE }).show]).toEqual([false, false]);
  });

  it("offers Ask for changes and Publish on practice data while nothing works", () => {
    expect(previewBar({ preview, shown: "orders", here: "5", light: IDLE })).toEqual({
      show: true, published: false, line: "Practice data", canAsk: true, elsewhere: false, working: false, canStop: false, status: "", canPublish: true
    });
  });

  it("offers Stop with the Builder's step while it works for the person, and neither asking nor publishing", () => {
    const bar = previewBar({ preview, shown: "orders", here: "5", light: { working: true, mine: true, status: "Making the list red", done: 2, total: 5 } });
    expect([bar.canStop, bar.status, bar.canAsk, bar.canPublish]).toEqual([true, "Making the list red · 2 of 5", false, false]);
  });

  it("leaves Stop to the person the Builder works for", () => {
    expect(previewBar({ preview, shown: "orders", here: "5", light: { working: true, mine: false, status: "" } }).canStop).toBe(false);
  });

  it("asks for changes only in the chat the draft came from", () => {
    const bar = previewBar({ preview, shown: "orders", here: "8", light: IDLE });
    expect([bar.canAsk, bar.elsewhere]).toEqual([false, true]);
  });

  it("says the version once it's published", () => {
    const bar = previewBar({ preview: { ...preview, published: 4 }, shown: "orders", here: "5", light: IDLE });
    expect([bar.line, bar.canAsk, bar.canPublish]).toEqual(["Published as version 4", false, false]);
  });

  it("sends the words trimmed, and nothing for blank", () => {
    expect([askedText("  make it red "), askedText("   "), askedText(undefined)]).toEqual(["make it red", "", ""]);
  });
});

/** The shell's preview, with stand-ins for its chat, work light, send, Stop and dock. */
function previewShell({ amazing = true } = {}) {
  const told = [];
  const messages = ref({ 5: [cardOf(31)] });
  const here = ref("5");
  const shown = ref("");
  const light = ref(IDLE);
  const scope = effectScope();
  const preview = scope.run(() => useDraftPreview({
    on: () => amazing,
    currentChatId: () => here.value,
    messagesByChat: () => messages.value,
    light: (chatId) => ({ ...light.value, chatId }),
    send: (payload) => told.push(["send", payload.text]),
    stop: (chatId) => told.push(["stop", chatId]),
    openApp: (app, path) => {
      told.push(["open", app.slug, path]);
      shown.value = app.slug;
    },
    shown: () => shown.value
  }));
  return { preview, told, messages, here, shown, light, stop: () => scope.stop() };
}
const CARD = { getBoundingClientRect: () => ({ left: 40, top: 300, width: 420, height: 120 }) };

describe("a draft's preview kept live", () => {
  it("opens the card's draft, the one way an app opens, and doesn't in Classic", () => {
    const shell = previewShell();
    const looked = shell.preview.look(cardOf(31), 5, CARD);
    const classic = previewShell({ amazing: false });
    const refused = classic.preview.look(cardOf(31), 5, CARD);
    expect([looked, shell.told, shell.preview.preview.value.cardId, refused, classic.told]).toEqual([true, [["open", "orders", draftAddress("orders")]], "31", false, []]);
    shell.stop();
    classic.stop();
  });

  it("loads the draft again in place, once, as the Builder saves it again in that chat", async () => {
    const shell = previewShell();
    shell.preview.look(cardOf(31), 5, CARD);
    shell.messages.value = { 5: [cardOf(31), cardOf(33)] };
    await nextTick();
    shell.messages.value = { 5: [cardOf(31), cardOf(33), { id: 34, kind: "text", body: { text: "There you go" } }] };
    await nextTick();
    expect([shell.told, shell.preview.refreshed.value, shell.preview.preview.value.versionId]).toEqual([
      [["open", "orders", "/apps/orders?version=draft"], ["open", "orders", "/apps/orders?version=draft"]], 1, "v33"
    ]);
    shell.stop();
  });

  it("shimmers for the load it follows alone: not again as the preview is shown again, nor over another draft's preview", async () => {
    const shell = previewShell();
    shell.preview.look(cardOf(31), 5, CARD);
    shell.messages.value = { 5: [cardOf(31), cardOf(33)] };
    await nextTick();
    const loaded = shell.preview.refreshed.value;
    shell.shown.value = "";
    await nextTick();
    const putAway = shell.preview.refreshed.value;
    shell.messages.value = { 5: [cardOf(31), cardOf(33), cardOf(35)] };
    await nextTick();
    shell.preview.look(cardOf(35), 5, CARD);
    shell.preview.look(cardOf(41, "stock"), 5, CARD);
    await nextTick();
    expect([loaded, putAway, shell.preview.refreshed.value]).toEqual([1, 0, 0]);
    shell.stop();
  });

  it("sends changes asked for to the open chat, the draft's, and Stop to that chat", () => {
    const shell = previewShell();
    shell.preview.look(cardOf(31), 5, CARD);
    const sent = [shell.preview.ask("  Make overdue orders red "), shell.preview.ask("  ")];
    shell.here.value = "8";
    sent.push(shell.preview.ask("Add a phone number"));
    shell.preview.stop();
    expect([sent, shell.told.slice(1)]).toEqual([[true, false, false], [["send", "Make overdue orders red"], ["stop", "5"]]]);
    shell.stop();
  });

  it("publishes as the card does, then shows the app live and asks an owner about the bubble", async () => {
    const shell = previewShell();
    shell.preview.look(cardOf(31), 5, CARD);
    server.home = { canManage: true, pins: [], apps: [{ id: 7, slug: "orders" }] };
    const number = await shell.preview.publish("orders", "5");
    const offer = await shell.preview.pinAsked("orders");
    await shell.preview.keepAsBubble(offer);
    expect([number, publishedDrafts.orders.number, shell.preview.preview.value.published, shell.told.at(-1), offer, server.asked]).toEqual([
      4, 4, 4, ["open", "orders", "/apps/orders"], { id: "7", pins: [] },
      [["publish", "orders"], ["appPublished", "5"], ["appsChanged"], ["setPins", ["7"]], ["appsChanged"]]
    ]);
    shell.stop();
  });
});

describe("the preview growing out of its card", () => {
  afterEach(() => {
    delete globalThis.document;
  });

  it("grows from the card noted as Have a look was pressed, not from the button", async () => {
    globalThis.document = { addEventListener: () => {}, removeEventListener: () => {} };
    const shown = ref(null);
    const app = { shown: () => shown.value, hide: () => {}, open: (opened) => { shown.value = { slug: opened.slug, name: opened.name }; } };
    let preview = null;
    const host = bareMount({
      setup: () => {
        const stage = useAmazingStage({
          amazing: ref(true), chats: ref([]), currentChatId: () => "5", page: ref(null), closePage: () => {}, live: ref(null), minimiseLive: () => {},
          draft: ref(""), focusComposer: () => {}, appShown: () => shown.value?.slug || "", app
        });
        preview = useDraftPreview({
          on: () => true, currentChatId: () => "5", messagesByChat: () => ({}), light: () => IDLE, send: () => {}, stop: () => {},
          openApp: (opened, path) => app.open(opened, path), shown: () => shown.value?.slug || ""
        });
        return { stage };
      },
      render: () => null
    });
    preview.look(cardOf(31), 5, CARD);
    await nextTick();
    expect(host.setup.stage.stage.value).toEqual({ open: true, screen: { kind: "app", title: "Orders", key: "app:orders" }, from: { left: 40, top: 300, width: 420, height: 120 }, entry: true });
    host.unmount();
  });
});

/** The bar drawn over app `slug` with `host` as the shell's preview, after `drive`. */
async function barOver(host, drive = () => {}, slug = "orders") {
  return renderedWithPresses(MercbotPreviewBar, { slug }, { provide: { [PREVIEW_KEY]: host }, drive });
}
function hostOf(bar, { offer = null, refreshed = 0 } = {}) {
  const asked = [];
  const now = ref(bar);
  return {
    asked,
    on: computed(() => true),
    preview: computed(() => previewOf(cardOf(31), 5)),
    refreshed: computed(() => refreshed),
    bar: computed(() => now.value),
    ask: (text) => { asked.push(["ask", text]); return true; },
    stop: () => asked.push(["stop"]),
    publish: async (slug, chatId) => {
      asked.push(["publish", slug, chatId]);
      now.value = previewBar({ preview: { ...previewOf(cardOf(31), 5), published: 4 }, shown: "orders", here: "5", light: IDLE });
      return 4;
    },
    pinAsked: async () => offer,
    keepAsBubble: async (pin) => { asked.push(["keepAsBubble", pin.id]); }
  };
}
const preview = previewOf(cardOf(31), 5);

describe("the bar as drawn", () => {
  it("says practice data and offers Publish and Ask for changes", async () => {
    const { text } = await barOver(hostOf(previewBar({ preview, shown: "orders", here: "5", light: IDLE })));
    expect(text).toBe("Practice data Publish Ask for changes Ask for changes Ask");
  });

  it("shows what the Builder is doing, with Stop, while it works", async () => {
    const host = hostOf(previewBar({ preview, shown: "orders", here: "5", light: { working: true, mine: true, status: "Making the list red", done: 2, total: 5 } }));
    const { text } = await barOver(host);
    expect(text).toBe("Practice data Making the list red · 2 of 5 Stop");
  });

  it("asks once more before publishing, then publishes in the draft's chat and asks an owner about the bubble", async () => {
    const host = hostOf(previewBar({ preview, shown: "orders", here: "5", light: IDLE }), { offer: { id: "7", pins: [] } });
    const confirming = await barOver(host, (setup) => { setup.confirming = true; });
    const after = await barOver(host, async (setup) => {
      setup.confirming = true;
      await setup.publish();
    });
    expect([confirming.text, after.text, host.asked]).toEqual([
      "Practice data Publish Orders for everyone in this home? Publish Not yet Ask for changes Ask for changes Ask",
      "Published as version 4 Keep it as a bubble for everyone? Yes Not now",
      [["publish", "orders", "5"]]
    ]);
  });

  it("says why publishing didn't work, in the server's words", async () => {
    const host = hostOf(previewBar({ preview, shown: "orders", here: "5", light: IDLE }));
    host.publish = async () => { throw new Error("Only the home's owners and admins can publish."); };
    const { text } = await barOver(host, async (setup) => {
      setup.confirming = true;
      await setup.publish();
    });
    expect(text).toBe("Practice data Publish Orders for everyone in this home? Publish Not yet Ask for changes Ask for changes Ask Only the home's owners and admins can publish.");
  });

  it("shimmers across the preview loaded again, and says it shows the newest draft", async () => {
    const { html, text } = await barOver(hostOf(previewBar({ preview, shown: "orders", here: "5", light: IDLE }), { refreshed: 1 }));
    expect([html.includes("mb-preview__shimmer"), text]).toEqual([true, "Practice data Showing the newest draft Publish Ask for changes Ask for changes Ask"]);
  });

  it("draws nothing over another app, nor where no shell gives a preview", async () => {
    const other = await barOver(hostOf(previewBar({ preview, shown: "stock", here: "5", light: IDLE })), () => {}, "stock");
    const classic = await renderedWithPresses(MercbotPreviewBar, { slug: "orders" }, { provide: {} });
    expect([other.text, classic.text, NO_PREVIEW.bar.value.show]).toEqual(["", "", false]);
  });
});
