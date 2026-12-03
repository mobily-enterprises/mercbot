import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { useArchivedChats } from "../../src/components/mercbot/useArchivedChats.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { useSidebarCommands } from "../../src/components/mercbot/useSidebarCommands.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";

// A person's archived chats, left out of the list at open (D-101): read a page at a time when the sidebar's Archived
// chats opens and on its "more", kept by the store when the list is read again, and read again when one of theirs is
// archived; and Invite's picks sent in one request. The routes are a stand-in paging the archived chats 100 at a time,
// as the server does, that records each request.
const world = vi.hoisted(() => ({ requests: [], archived: [], bodies: [] }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, { method = "GET", body } = {}) {
      world.requests.push(`${method} ${url}`);
      if (body) world.bodies.push(body);
      const address = new URL(url, "http://localhost");
      if (address.pathname.endsWith("/members")) return { chat: { id: "1", kind: "public", title: "Kitchen", place: {}, people: [], bots: [] } };
      const after = address.searchParams.get("after");
      const from = after ? world.archived.indexOf(after) + 1 : 0;
      const shown = world.archived.slice(from, from + 100);
      return {
        chats: shown.map((id) => ({ id, kind: "public", title: `Old ${id}`, archivedAt: "2026-12-01T10:00:00.000Z", place: {}, people: [], bots: [] })),
        next: from + 100 < world.archived.length ? shown.at(-1) : null,
        ...(after ? {} : { archivedCount: world.archived.length })
      };
    }
  })
}));

beforeEach(() => {
  setCurrentHome("rossi");
  world.requests = [];
  world.bodies = [];
});

/** A page's store holding one chat in use, and its archived chats as the shell keeps them. */
function page(archived) {
  world.archived = Array.from({ length: archived }, (_, at) => String(900 - at));
  const chats = ref([toChatRow({ id: "1", kind: "public", title: "Kitchen", place: {}, people: [], bots: [] })]);
  const store = useChatMessages({ chats, currentChatId: () => "" });
  return { chats, store, archived: useArchivedChats({ store, count: archived }) };
}

describe("archived chats on demand", () => {
  it("are read a page at a time when shown, once, whatever their number", async () => {
    for (const count of [2, 200]) {
      const { chats, archived } = page(count);
      world.requests = [];
      await Promise.all([archived.load(), archived.load()]);
      await archived.load();
      expect(world.requests, `${count}: the first page once`).toEqual(["GET /api/w/rossi/chats?archived=only"]);
      expect(chats.value.length).toBe(1 + Math.min(count, 100));
      expect(archived.more.value).toBe(count > 100 ? "801" : null);
    }
  });

  it("read their next page on more, and stay when the list is read again", async () => {
    const { chats, store, archived } = page(200);
    await archived.load();
    await archived.load({ more: true });
    await archived.load({ more: true });
    expect(world.requests).toEqual(["GET /api/w/rossi/chats?archived=only", "GET /api/w/rossi/chats?archived=only&after=801"]);
    expect(chats.value.filter((chat) => chat.archivedAt).length).toBe(200);
    store.mergeChats([{ id: "1", kind: "public", title: "Kitchen", place: {}, people: [], bots: [] }], 0);
    expect(chats.value.length, "the list leaves them out; the store keeps them").toBe(201);
  });

  it("are counted again, with their first page, when one is archived; a list read says the count", async () => {
    const { archived } = page(3);
    world.archived = [...world.archived, "950"];
    await archived.changed();
    expect([world.requests, archived.archivedCount.value]).toEqual([["GET /api/w/rossi/chats?archived=only"], 4]);
    archived.counted(7);
    expect(archived.archivedCount.value).toBe(7);
  });

  it("open from the sidebar's Archived chats and its more", async () => {
    const { store, archived } = page(150);
    const { runCommand } = useSidebarCommands({ sections: ref([]), editingSectionId: ref(""), store, team: {}, dropChat: () => {}, open: {},
      copy: () => {}, reportFailure: (message, error) => { throw error || new Error(message); }, homeName: () => "", homeSlug: () => "rossi", more: ref({}), archived });
    shellPreferences.archivedExpanded = false;
    await runCommand({ name: "toggleArchived", args: {} });
    await runCommand({ name: "moreArchived", args: {} });
    await runCommand({ name: "toggleArchived", args: {} });
    expect(world.requests).toEqual(["GET /api/w/rossi/chats?archived=only", "GET /api/w/rossi/chats?archived=only&after=801"]);
  });
});

describe("Invite's picks", () => {
  it("go to the room in one request, for 2 picks as for 24", async () => {
    for (const count of [2, 24]) {
      world.requests = [];
      world.bodies = [];
      const { store } = page(0);
      const { runCommand } = useSidebarCommands({ sections: ref([]), editingSectionId: ref(""), store, team: {}, dropChat: () => {}, open: {},
        copy: () => {}, reportFailure: (message, error) => { throw error || new Error(message); }, homeName: () => "", homeSlug: () => "rossi", more: ref({}) });
      const picks = Array.from({ length: count }, (_, at) => ({ kind: at % 2 ? "bot" : "person", id: String(at + 10) }));
      await runCommand({ name: "invite", args: { chatId: "1", picks } });
      expect(world.requests).toEqual(["POST /api/w/rossi/chats/1/members"]);
      expect(world.bodies[0]).toEqual({
        people: picks.filter((pick) => pick.kind === "person").map((pick) => pick.id),
        bots: picks.filter((pick) => pick.kind === "bot").map((pick) => pick.id)
      });
    }
  });
});
