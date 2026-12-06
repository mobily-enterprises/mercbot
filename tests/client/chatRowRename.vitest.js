import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildSidebarModel, toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { theme } from "../../src/theme/index.js";

// A chat renamed in place from its row (its menu's Rename): the row's name becomes Vuetify's field, named Chat name,
// holding the chat's name, with its members' names as the placeholder. What's typed is the new name; Enter, or leaving
// the field, keeps it, trimmed, and a name left empty goes back to the members' names (a title of null); Escape keeps
// the old one. The field's own events (what's typed, a key, leaving it) are sent as the person's would be.
const { default: MercbotChatList } = await import("../../src/components/mercbot/MercbotChatList.vue");

const ANNA = { userId: "1", name: "Anna Rossi" };
const GARDEN = toChatRow({
  id: "5", kind: "public", title: "Garden", everyone: false, directBotId: null, archivedAt: null, lastActivityAt: "2026-11-22T10:00:00.000Z",
  people: [ANNA], bots: [], latest: null, place: { pinPosition: null, sectionId: null, hidden: false, unread: false }
});
const key = (name) => ({ key: name, preventDefault: () => {}, stopPropagation: () => {} });

afterEach(() => vi.unstubAllGlobals());

/**
 * The list with Garden's row being renamed: its HTML, the commands it sent, and its name field's own events, which run
 * what the person's typing, keys and leaving the field run.
 */
async function renaming() {
  vi.stubGlobal("document", { querySelector: () => null });
  const commands = [];
  let field = null;
  const model = buildSidebarModel({ chats: [GARDEN], sections: [], publicRooms: [], people: [{ id: "1", name: "Anna Rossi" }], bots: [], me: "1", folded: {}, more: {} });
  const app = createSSRApp({ render: () => h(MercbotChatList, { model, sections: [], me: "1", onCommand: (entry) => commands.push(entry) }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    serverPrefetch() {
      if (this.$.type === MercbotChatList) this.$.setupState.startRename(GARDEN);
      if (this.$.type.name === "VTextField") field = this.$.vnode.props;
    }
  });
  const html = (await renderToString(app)).replaceAll("&#39;", "'");
  return {
    html,
    commands,
    type: (words) => field["onUpdate:modelValue"](words),
    press: (name) => field.onKeydown(key(name)),
    leave: () => field.onBlur(new Event("blur"))
  };
}

describe("a chat renamed in place", () => {
  it("shows the field, named Chat name, with the chat's name and its members' names as the placeholder", async () => {
    const { html } = await renaming();
    const input = html.match(/<input[^>]*aria-label="Chat name"[^>]*>/u)?.[0] || "";
    expect([/value="([^"]*)"/u.exec(input)?.[1], /placeholder="([^"]*)"/u.exec(input)?.[1]]).toEqual(["Garden", "Its members' names"]);
  });

  it("keeps what's typed, trimmed, on Enter", async () => {
    const row = await renaming();
    row.type("  Allotment ");
    row.press("Enter");
    row.leave();
    expect(row.commands).toEqual([{ name: "renameChat", args: { chatId: "5", title: "Allotment" } }]);
  });

  it("keeps what's typed when the field is left", async () => {
    const row = await renaming();
    row.type("Allotment");
    row.leave();
    expect(row.commands).toEqual([{ name: "renameChat", args: { chatId: "5", title: "Allotment" } }]);
  });

  it("goes back to its members' names when the name is left empty", async () => {
    const row = await renaming();
    row.type("   ");
    row.press("Enter");
    expect(row.commands).toEqual([{ name: "renameChat", args: { chatId: "5", title: null } }]);
  });

  it("keeps the old name on Escape", async () => {
    const row = await renaming();
    row.type("Allotment");
    row.press("Escape");
    row.leave();
    expect(row.commands).toEqual([]);
  });
});

// Quality pass: a chat's name renamed from its row stops at 120 characters, as the details' Rename field does.
describe("a chat's name typed in its row", () => {
  it("stops at 120 characters, as the details' Chat name does", async () => {
    const { html } = await renaming();
    const [field] = [...html.matchAll(/<input[^>]*aria-label="Chat name"[^>]*>/gu)].map(([tag]) => tag);
    expect(/maxlength="(\d+)"/u.exec(field)?.[1]).toBe("120");
  });
});
