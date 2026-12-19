import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { buildHttpError } from "@jskit-ai/http-runtime/client";
import { messageMenuItems } from "../../src/components/mercbot/messageMenus.js";

// A chat's bots asked for their reply, and Mercbot's server failed in a way nobody planned for: its answer carries the
// failure's reference, which its log line names. The chat's error line says so with the reference, and its menu's Copy
// reference copies exactly it, to mention when reporting the problem; a reply refused without one offers no Copy
// reference. The reply route is a stand-in: `failure` is what it throws, as JSKIT's client builds it from the answer.
const route = vi.hoisted(() => ({ failure: null, asked: 0 }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: async () => {},
  chatsApi: { reply: async () => { route.asked += 1; throw route.failure; } }
}));
const { useChatWork } = await import("../../src/components/mercbot/useChatWork.js");

/** The server's answer to a failure nobody planned for: hidden words, and the reference its log line names. */
const UNEXPECTED = buildHttpError({ status: 500 }, { error: "Internal server error.", code: "internal_server_error", params: {}, details: { ref: "A7K2" } });
/** A refusal with no words of its own and no reference. */
const NOT_FOUND = buildHttpError({ status: 404 }, { error: "Request failed with status 404." });

/** The error line chat 9 shows once its reply fails with `failure`. */
async function errorLine(failure) {
  route.failure = failure;
  route.asked = 0;
  const appended = [];
  const store = {
    messagesByChat: ref({ 9: [] }),
    appendMessages: (_chatId, messages) => appended.push(...messages),
    updateChat: () => {}
  };
  await useChatWork({ store }).requestReply("9");
  return appended.find((message) => message.kind === "error");
}

/** The titles of a message's menu, and what each of its Copy items copies. */
function menuOf(message) {
  const copied = [];
  const items = messageMenuItems(message, { reply: () => {}, copy: (copy) => copied.push(copy) });
  for (const item of items.filter((each) => each.title.startsWith("Copy"))) item.run();
  return [items.map((item) => item.title), copied];
}

describe("a reply that failed on Mercbot's side", () => {
  it("says so in the chat with the failure's reference", async () => {
    expect((await errorLine(UNEXPECTED)).body.text).toBe("Couldn't get a reply. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.");
  });

  it("is asked for once: a failure with a reference is the server's answer, not a restart to wait out", async () => {
    await errorLine(UNEXPECTED);
    expect(route.asked).toBe(1);
  });

  it("offers Copy reference, which copies exactly the reference", async () => {
    expect(menuOf(await errorLine(UNEXPECTED))).toEqual([
      ["Reply", "Copy", "Copy reference"],
      [
        { text: "Couldn't get a reply. Something went wrong on Mercbot's side. Try again, and if it keeps happening, mention Ref A7K2.", what: "Message" },
        { text: "A7K2", what: "Reference" }
      ]
    ]);
  });
});

describe("a reply refused without a reference", () => {
  it("offers no Copy reference", async () => {
    expect(menuOf(await errorLine(NOT_FOUND))[0]).toEqual(["Reply", "Copy"]);
  });
});

describe("a bot's sorry for a reply that failed on the server, after the page stopped waiting", () => {
  it("offers Copy reference, which copies exactly the reference its words name", () => {
    const text = "Sorry, something went wrong on my side and I couldn't finish that. Ask me again and I'll pick it up from where things are. If it keeps happening, mention Ref Q4ZT.";
    expect(menuOf({ id: "52", kind: "text", role: "bot", body: { text, ref: "Q4ZT" } })).toEqual([
      ["Reply", "Copy", "Copy reference"],
      [{ text, what: "Message" }, { text: "Q4ZT", what: "Reference" }]
    ]);
  });
});
