import { describe, expect, it, vi } from "vitest";
import { attributes, elements, rendered, textOf, wordsIn } from "./ssrRendered.js";

// What a screen reader finds of a chat's parts, each by its role and the name a person hears: a right-click menu is a
// menu of menu items (MercbotContextMenu.vue), the line of bots at work is the status named Working, apart from the chat's
// other statuses (MercbotStatusLine.vue), the message box is a group named Message box, the message replied to a group
// named Replying to, and files dragged over the chat show their zone's line in a live region, once, never hidden from
// the screen reader beside a second copy for it (MercbotChatPanel.vue); in the sidebar, Rooms' pinned rows are the list named
// Pinned rooms (MercbotChatList.vue). Vuetify's menus are drawn in place, open, as a page shows them once opened; the chat's
// timeline is a stand-in.
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    VMenu: defineComponent({
      name: "VMenu",
      setup: (_props, { slots }) => () => h("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()])
    })
  };
});
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ setup: () => () => h("div") }) };
});
const { default: MercbotContextMenu } = await import("../../src/components/mercbot/MercbotContextMenu.vue");
const { default: MercbotStatusLine } = await import("../../src/components/mercbot/MercbotStatusLine.vue");
const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");
const { default: MercbotChatList } = await import("../../src/components/mercbot/MercbotChatList.vue");
const { buildSidebarModel, toChatRow } = await import("../../src/components/mercbot/chatDirectory.js");

const ITEMS = [
  { title: "Pin", icon: "$keepFilled", run: () => {} },
  { divider: true },
  { title: "Move to", icon: "$driveFileMove", submenu: [{ title: "Work", checked: true, run: () => {} }, { title: "Unassigned", checked: false, run: () => {} }] },
  { title: "Delete", icon: "$delete", danger: true, run: () => {} }
];
const PANTRY = { id: "1", name: "Pantry", color: "#2E7D32", shape: "round" };
const MERCBOT = { id: "2", name: "Mercbot", color: "#000000", shape: "round" };
const CHAT = { id: "9", kind: "private", title: "Kitchen", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna" }], bots: [] };
const PANEL = { chat: CHAT, messages: [], me: "1", columnWidth: 640, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {} };

/** Each element whose opening tag matches `pattern`: its role and its words. */
function rolesOf(html, pattern) {
  const tags = [...html.matchAll(/<[\w-]+(?:\s[^>]*)?>/gu)].map(([tag]) => tag).filter((tag) => pattern.test(tag));
  return tags.map((tag, at) => [attributes(tag).role, wordsIn(html, pattern)[at]]);
}

/** A drag carrying files, as the browser makes it. */
function filesDragged() {
  const event = new Event("dragenter", { cancelable: true });
  Object.defineProperty(event, "dataTransfer", { value: { types: ["Files"], files: [], dropEffect: "copy" } });
  return event;
}

describe("a right-click menu", () => {
  it("is a menu, and a submenu a menu of its own", async () => {
    const { html } = await rendered(MercbotContextMenu, { modelValue: true, items: ITEMS });
    expect(elements(html, /class="v-list[\s"]/u).map((list) => list.role)).toEqual(["menu", "menu"]);
  });

  it("has a menu item for each row, and a menuitemradio for each of a submenu's choices", async () => {
    const { html } = await rendered(MercbotContextMenu, { modelValue: true, items: ITEMS });
    expect(rolesOf(html, /class="v-list-item[\s"]/u)).toEqual([
      ["menuitem", "Pin"], ["menuitem", "Move to"], ["menuitemradio", "Work"], ["menuitemradio", "Unassigned"], ["menuitem", "Delete"]
    ]);
  });
});

describe("the line of bots at work", () => {
  it("is the status named Working while one bot works", async () => {
    const { html } = await rendered(MercbotStatusLine, { status: "Reading the recipe", faces: [] });
    expect(elements(html, /role="status"/u).map((status) => status["aria-label"])).toEqual(["Working"]);
  });

  it("is the status named Working while several bots take turns", async () => {
    const { html } = await rendered(MercbotStatusLine, { status: "Thinking it over", faces: [PANTRY, MERCBOT] });
    expect(elements(html, /role="status"/u).map((status) => status["aria-label"])).toEqual(["Working"]);
  });
});

describe("a chat's message box", () => {
  it("is the group named Message box, holding the field a person writes in", async () => {
    const { html } = await rendered(MercbotChatPanel, PANEL);
    const box = elements(html, /class="mb-composer[\s"]/u).map((group) => [group.role, group["aria-label"]]);
    const field = elements(html, /class="mb-composer__input[\s"]/u).map((input) => input["aria-label"]);
    expect([box, field]).toEqual([[["group", "Message box"]], ["Message Kitchen"]]);
  });
});

describe("a reply being written", () => {
  it("shows the message replied to in the group named Replying to, with Stop replying", async () => {
    const { html } = await rendered(MercbotChatPanel, PANEL, (panel) => panel.startReply({ id: "5", body: { text: "Is the oven on?" } }));
    const group = elements(html, /class="mb-composer__reply[\s"]/u).map((element) => [element.role, element["aria-label"]]);
    const inside = elements(html.slice(html.indexOf('class="mb-composer__reply"')), /aria-label="Stop replying"/u).length;
    expect([group, wordsIn(html, /class="mb-composer__reply[\s"]/u), inside]).toEqual([[["group", "Replying to"]], ["Is the oven on?"], 1]);
  });
});

describe("Rooms' pinned rows", () => {
  it("are the list named Pinned rooms: the everyone chat, then the rooms the person pinned", async () => {
    const room = (id, title, extra) => toChatRow({
      id, kind: "public", title, everyone: false, directBotId: null, archivedAt: null, lastActivityAt: `2026-11-22T10:1${id}:00.000Z`,
      people: [{ userId: "1", name: "Anna Rossi" }], bots: [], latest: null, place: { pinPosition: null, sectionId: null, hidden: false, unread: false }, ...extra
    });
    const chats = [room("1", "Rossi family", { everyone: true }), room("2", "Kitchen reno", { place: { pinPosition: 0, sectionId: null, hidden: false, unread: false } }), room("3", "Garden")];
    const model = buildSidebarModel({ chats, sections: [], publicRooms: [], people: [{ id: "1", name: "Anna Rossi" }], bots: [], me: "1", folded: {}, more: {} });
    const { html } = await rendered(MercbotChatList, { model, sections: [], me: "1", homeName: "Rossi family" });
    const lists = elements(html, /aria-label="Pinned rooms"/u).map((list) => list.class);
    const start = html.indexOf('aria-label="Pinned rooms"');
    const rows = elements(html.slice(start, html.indexOf("</ul>", start)), /class="mb-row[\s"]/u).map((row) => row["aria-label"]);
    expect([lists, rows]).toEqual([["mb-rows mb-rows--pinned"], ["Rossi family", "Kitchen reno"]]);
  });
});

describe("files dragged over a chat", () => {
  it("show their zone's line in a live region kept in the page, said once and hidden from no one", async () => {
    const { html } = await rendered(MercbotChatPanel, PANEL, (panel) => panel.dropEnter(filesDragged()));
    const live = elements(html, /class="mb-chat__drop-live[\s"]/u).map((element) => element["aria-live"]);
    const hidden = elements(html, /class="mb-drop[\s"]/u).map((zone) => zone["aria-hidden"] ?? null);
    const said = textOf(html).split("Drop to add to this chat").length - 1;
    expect([live, wordsIn(html, /class="mb-chat__drop-live[\s"]/u), hidden, said]).toEqual([["polite"], ["Drop to add to this chat"], [null], 1]);
  });
});
