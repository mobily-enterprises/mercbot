import { computed, effectScope, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { useOpenPage } from "../../src/components/mercbot/useOpenPage.js";
import { useShellAddress } from "../../src/components/mercbot/useShellAddress.js";

// A page open in place of the chat (D-74), named in the address: ?page=<path>&pageBot=<bot>&pageChat=<chat of a
// /files/chat page>. It's titled and stamped by the open chat's newest card of it, else named for its file; it opens over
// the chat it's in, else the open one, and closes in place, the address keeping the rest. The route and router are
// stand-ins recording each call; the shell's address (useShellAddress) is the real one.

/** The shell at `query`, chat `open` shown, with `messages` in it and Chef as bot 7. */
function shellAt(query, { messages = [], open = "4" } = {}) {
  const route = reactive({ query });
  const go = (to) => {
    route.query = to.query;
  };
  const router = { push: vi.fn(go), replace: vi.fn(go) };
  const scope = effectScope();
  const page = scope.run(() => {
    const { chatQuery } = useShellAddress({ route, router, openDirect: () => {}, showDetails: () => {}, shownChatId: () => open });
    return useOpenPage({
      route,
      router,
      messages: computed(() => messages),
      botName: (botId) => (botId === "7" ? "Chef" : ""),
      chatQuery,
      currentChatId: () => open
    });
  });
  return { page, router, stop: () => scope.stop() };
}

const PLAN = "/files/bot/Pages/weekly-plan.html";
const card = (id, path, title) => ({ id, kind: "page", body: { path, title } });

describe("the page the address names", () => {
  it("is titled and stamped by the chat's newest card of it", () => {
    const messages = [card(10, PLAN, "Plan, first save"), { id: 11, kind: "text", body: { text: "Here it is" } }, card(12, PLAN, "Weekly plan"), card(13, "/files/bot/Pages/other.html", "Other")];
    const shell = shellAt({ chat: "4", page: PLAN, pageBot: "7" }, { messages });
    expect(shell.page.openPage.value).toEqual({ path: PLAN, botId: "7", chatId: null, title: "Weekly plan", stamp: "12", botName: "Chef" });
    shell.stop();
  });

  it("is named for its file without .html or .md, dashes as spaces, when the chat has no card of it", () => {
    const html = shellAt({ page: PLAN, pageBot: "7" });
    const markdown = shellAt({ page: "/files/chat/5/meal-ideas.md", pageBot: "7", pageChat: "5" });
    expect([html.page.openPage.value, markdown.page.openPage.value]).toEqual([
      { path: PLAN, botId: "7", chatId: null, title: "weekly plan", stamp: "", botName: "Chef" },
      { path: "/files/chat/5/meal-ideas.md", botId: "7", chatId: "5", title: "meal ideas", stamp: "", botName: "Chef" }
    ]);
    html.stop();
    markdown.stop();
  });

  it("is The bot's when its bot isn't known", () => {
    const shell = shellAt({ page: PLAN, pageBot: "99" });
    expect(shell.page.openPage.value.botName).toBe("The bot");
    shell.stop();
  });

  it("is none when the address names no page", () => {
    const shell = shellAt({ chat: "4" });
    expect(shell.page.openPage.value).toBeNull();
    shell.stop();
  });
});

describe("opening a page", () => {
  it("opens it over the chat it's in, naming that chat as the page's", () => {
    const shell = shellAt({ chat: "4" });
    shell.page.showPage({ path: "/files/chat/5/notes.md", botId: "7", chatId: "5" });
    expect(shell.router.push.mock.calls).toEqual([[{ query: { chat: "5", page: "/files/chat/5/notes.md", pageBot: "7", pageChat: "5" } }]]);
    shell.stop();
  });

  it("opens it over the open chat, naming no chat as the page's, when it's in none", () => {
    const shell = shellAt({ chat: "4" });
    shell.page.showPage({ path: PLAN, botId: "7" });
    expect(shell.router.push.mock.calls).toEqual([[{ query: { chat: "4", page: PLAN, pageBot: "7" } }]]);
    shell.stop();
  });

  it("names no chat when none is open", () => {
    const shell = shellAt({}, { open: "" });
    shell.page.showPage({ path: PLAN, botId: "7" });
    expect(shell.router.push.mock.calls).toEqual([[{ query: { page: PLAN, pageBot: "7" } }]]);
    shell.stop();
  });
});

describe("closing a page", () => {
  it("takes the page out of the address in place, keeping the chat and the card beside it", () => {
    const shell = shellAt({ chat: "4", member: "bot:7", page: "/files/chat/5/notes.md", pageBot: "7", pageChat: "5" });
    shell.page.closePage();
    expect([shell.router.replace.mock.calls, shell.router.push.mock.calls]).toEqual([[[{ query: { chat: "4", member: "bot:7" } }]], []]);
    shell.stop();
  });
});
