import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, nextTick, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { doorName } from "../../src/components/mercbot/doorRow.js";
import { callAnnouncement, sceneSummary } from "../../src/components/mercbot/sceneWords.js";
import { useRoomCalls } from "../../src/components/mercbot/useRoomCalls.js";
import { useWaitingMarks } from "../../src/components/mercbot/useWaitingMarks.js";
import MercbotAmazingHeader from "../../src/components/mercbot/MercbotAmazingHeader.vue";

// Drawn things are readable (amazing mode, plan item 18, plan-review gap 9): each scene says in words where the person
// is, who's there and what's busy; doors say their marks; calls are announced politely, never taking focus, and Alt+G
// answers the newest; every effect has a still version where motion is reduced.
const ME = "7";
const GUIDE = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const LAUNCH = {
  id: "4",
  title: "Launch party",
  people: [{ userId: 7, name: "Sam Bianchi" }, { userId: 8, name: "Anna Rossi" }, { userId: 9, name: "Tom Neri" }],
  bots: [{ botId: 1, name: "Mercbot" }, { botId: 2, name: "Penny", color: "#2B74D8", shape: "cloud" }]
};

describe("a scene in words", () => {
  it("names the place, everyone there (you first, Mercbot last), who's at work and what its things hold", () => {
    expect(sceneSummary({ chat: LAUNCH, title: "Launch party", me: ME, guide: GUIDE, scene: "studio", working: ["2"], counts: { tasks: 3 } }))
      .toBe("Launch party · you, Anna, Tom, Penny, Mercbot · Penny is working · 3 recurring tasks");
  });

  it("says one of a thing, several at work, and nothing it hasn't read yet", () => {
    const busy = { ...LAUNCH, bots: [...LAUNCH.bots, { botId: 3, name: "Rex" }] };
    expect(sceneSummary({ chat: busy, title: "Launch party", me: ME, guide: GUIDE, scene: "studio", working: ["2", "3"], counts: { tasks: 1, files: 0, pinned: 2 } }))
      .toBe("Launch party · you, Anna, Tom, Penny, Rex, Mercbot · Penny and Rex are working · 1 recurring task · no files · 2 pinned pages");
  });

  it("calls a chat of two people a quiet corner, without Mercbot, and an archived room in the attic", () => {
    const quiet = { id: "30", directPerson: { userId: "8", name: "Anna Rossi" }, people: [{ userId: 7, name: "Sam Bianchi" }, { userId: 8, name: "Anna Rossi" }], bots: [] };
    expect(sceneSummary({ chat: quiet, title: "Anna Rossi", me: ME, guide: GUIDE, scene: "quiet" })).toBe("Quiet corner with Anna Rossi · you, Anna");
    expect(sceneSummary({ chat: { ...LAUNCH, archivedAt: "2026-12-01" }, title: "Launch party", me: ME, guide: GUIDE, scene: "studio" }))
      .toBe("Launch party, in the attic · you, Anna, Tom, Penny, Mercbot");
  });

  it("is the drawn room's name, as a region a screen reader lands on", async () => {
    const app = createSSRApp({ render: () => h(MercbotAmazingHeader, { bot: GUIDE, room: LAUNCH, roomTitle: "Launch party", me: ME, working: ["2"] }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    expect(html).toMatch(/<div class="mb-scene [^"]*"[^>]* role="region" aria-label="Launch party · you, Anna, Tom, Penny, Mercbot · Penny is working"/u);
  });
});

describe("marks in names", () => {
  it("says a door's marks after its name", () => {
    expect(doorName("Launch party", { mentions: 2, waitingCards: 1, unread: true, state: "new", callable: true }))
      .toBe("Launch party, calling you, 2 mentions, waiting for you");
  });
});

describe("calls, heard", () => {
  it("say the room, its line, and the key that answers", () => {
    expect(callAnnouncement({ title: "Rome trip", line: "Anna, in Rome trip: can you check the dates?" }))
      .toBe("Rome trip is calling. Anna, in Rome trip: can you check the dates? Alt+G to go there.");
  });

  describe("in the shell", () => {
    let listeners = {};
    beforeEach(() => {
      vi.useFakeTimers();
      listeners = {};
      vi.stubGlobal("document", {
        hidden: false,
        querySelector: () => null,
        addEventListener: (type, listener) => { listeners[type] = [...(listeners[type] || []), listener]; },
        removeEventListener: () => {}
      });
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const mention = (id) => ({ id, authorUserId: "8", preview: "cake?", body: { mentionedPeople: [{ id: ME }] } });
    const room = (id, title) => ({ id, title, kind: "public", place: {}, people: [{ userId: "8", name: "Anna" }], bots: [], unread: true, mentioned: true, latest: mention(`${id}0`), preview: "cake?" });

    function shell() {
      const state = reactive({ chats: [{ id: "1", title: "Mine", place: {}, people: [], bots: [] }], open: "1" });
      const opened = [];
      let calls = null;
      const mounted = bareMount({
        setup() {
          const waiting = useWaitingMarks({ chats: () => state.chats, me: () => ME, openId: () => state.open, messagesByChat: () => ({}), markRead: () => {} });
          calls = useRoomCalls({
            on: () => true, waiting, chats: () => state.chats, me: () => ME, currentChatId: () => state.open, messagesByChat: () => ({}),
            addressedChatId: () => "", selectChat: (chatId) => { opened.push(chatId); state.open = chatId; },
            stage: { open: () => false, putAway: () => {} }, live: () => null
          });
          return () => h("div");
        }
      });
      return { state, opened, calls: () => calls, unmount: mounted.unmount };
    }
    const press = (event) => {
      const done = { prevented: false };
      for (const listener of listeners.keydown || []) listener({ ...event, preventDefault: () => { done.prevented = true; } });
      return done.prevented;
    };

    it("are announced in a polite live region as they come, the newest", async () => {
      const page = shell();
      await nextTick();
      page.state.chats = [...page.state.chats, room("2", "Rome trip")];
      await nextTick();
      expect(page.calls().announcement.value).toBe("Rome trip is calling. Anna, in Rome trip: cake? Alt+G to go there.");
      vi.advanceTimersByTime(10);
      page.state.chats = [...page.state.chats, room("3", "Launch party")];
      await nextTick();
      expect(page.calls().announcement.value).toBe("Launch party is calling. Anna, in Launch party: cake? Alt+G to go there.");
      page.unmount();
    });

    it("are answered by Alt+G, the newest first", async () => {
      const page = shell();
      await nextTick();
      page.state.chats = [...page.state.chats, room("2", "Rome trip")];
      await nextTick();
      vi.advanceTimersByTime(10);
      page.state.chats = [...page.state.chats, room("3", "Launch party")];
      await nextTick();
      expect(press({ key: "g", code: "KeyG", altKey: true })).toBe(true);
      expect(press({ key: "g", code: "KeyG", altKey: false })).toBe(false);
      expect(page.opened).toEqual(["3"]);
      page.unmount();
    });
  });
});

describe("every effect has a still version", () => {
  const source = (name) => readFileSync(new URL(`../../src/components/mercbot/${name}`, import.meta.url), "utf8");
  const reducedBlocks = (text) => text.split("@media (prefers-reduced-motion: reduce)").slice(1).map((rest) => rest.slice(0, rest.indexOf("\n}\n")));

  it("a call fades in rather than sliding, and never wiggles", () => {
    const still = reducedBlocks(source("MercbotRoomCall.vue")).join("\n");
    expect(still).toMatch(/\.mb-room-call \{\s*animation: mb-room-call-fade 120ms linear;/u);
    expect(still).toMatch(/\.mb-room-call--ringing \.mb-room-call__room \{\s*animation: none;/u);
  });

  it("a landing's glow is a still outline", () => {
    const still = reducedBlocks(source("MercbotRoomCall.vue")).join("\n");
    expect(still).toMatch(/\.mb-landed::after \{\s*opacity: 1;\s*animation: none;/u);
  });

  it("the return door only fades, quickly", () => {
    const still = reducedBlocks(source("MercbotAmazingHeader.vue")).join("\n");
    expect(still).toMatch(/\.mb-amazing-return-leave-active \{\s*transition: opacity 120ms linear;/u);
  });
});
