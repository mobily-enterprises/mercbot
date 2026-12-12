import { describe, expect, it } from "vitest";
import AppAskBot from "../../src/components/apps/AppAskBot.vue";
import { elements } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// "Ask <bot>" in an app's bar (AppAskBot.vue, D-147): its name says when the bot has something new, it says whether the
// chat is open, a compact window's says only "Ask", and a press opens or closes the chat.
const PANTRY = { id: "b1", name: "Pantry" };

async function draw(props = {}) {
  const changes = [];
  const page = await renderedWithPresses(AppAskBot, { bot: PANTRY, "onUpdate:modelValue": (open) => changes.push(open), ...props });
  const [button] = elements(page.html, /data-tour="app-ask-bot"/u);
  return { changes, drawn: page.drawn, text: page.text, name: button["aria-label"], expanded: button["aria-expanded"] };
}

describe("an app's Ask button", () => {
  it("is named for the bot", async () => {
    const { name, text } = await draw();
    expect([name, text]).toEqual(["Ask Pantry", "Ask Pantry"]);
  });

  it("is named for the bot's news when it has something new", async () => {
    expect((await draw({ unread: true })).name).toBe("Ask Pantry: something new");
  });

  it("says whether the chat is open", async () => {
    expect([(await draw()).expanded, (await draw({ modelValue: true })).expanded]).toEqual(["false", "true"]);
  });

  it("in a compact window says Ask, its name still saying whom", async () => {
    const { name, text } = await draw({ compact: true });
    expect([name, text]).toEqual(["Ask Pantry", "Ask"]);
  });

  it("pressed, opens the chat when closed and closes it when open", async () => {
    const closed = await draw();
    pressOf(closed.drawn, "VBtn", "Ask Pantry")();
    const open = await draw({ modelValue: true });
    pressOf(open.drawn, "VBtn", "Ask Pantry")();
    expect([closed.changes, open.changes]).toEqual([[true], [false]]);
  });
});
