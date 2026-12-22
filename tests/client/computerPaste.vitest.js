import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { rendered } from "./ssrRendered.js";
import { keysymsOf, readPaste, typeOn } from "../../src/components/mercbot/computerPaste.js";

// Pasting into a chat's computer (D-282): the person in control taps Paste, Mercbot reads what they copied (or, where
// the browser won't, they paste it into a box) and sends it to the server, which checks they're in control and puts it
// into the computer's browser exactly when its page has the focus. With another window in front the page types it key
// by key, where only what the computer's keyboard types arrives (measured in D-282): plain letters, digits and signs, a
// line end and a tab; anything else is named before anything is typed, and left out only if the person says so. The
// server, noVNC and the clipboard are stand-ins: the server answers `answers` in turn, else that it put the text in.
const pastes = vi.hoisted(() => ({ asked: [], answers: [] }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  return {
    computerKey: (chatId) => String(chatId ?? ""),
    computerApi: {
      wake: () => Promise.resolve({}),
      paste: (chatId, body) => {
        pastes.asked.push([chatId, body]);
        return pastes.answers.shift() ?? Promise.resolve({ inserted: true, messages: [] });
      }
    },
    useComputerStream: () => ({ state: ref("awake"), error: ref(""), start: ref(null), heard: ref(true), link: ref({ status: "open" }), learned() {}, reconnect() {} }),
    afterStateChange: () => ""
  };
});
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/browser.js", async (importOriginal) => ({
  copiedText: (await importOriginal()).copiedText,
  enterLandscapeFullScreen: () => {},
  leaveLandscapeFullScreen: () => {},
  isPhone: () => false,
  pageMediaQuery: () => null
}));

const { default: MercbotPasteButton } = await import("../../src/components/mercbot/MercbotPasteButton.vue");
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

const LEFT_OUT = "Some characters (accented letters, other alphabets, emoji) can only be pasted into the computer's browser: here they'd be left out.";
// The server's answer when another window is in front of the computer's browser.
const NOT_IN_FRONT = () => Promise.resolve({ inserted: false, messages: [] });

/** The clipboard as the browser offers it: `readText` answers `copied`, or fails with `refusal`; none at all for null. */
function clipboard(copied, refusal = null) {
  const readText = refusal ? () => Promise.reject(refusal) : () => Promise.resolve(copied);
  vi.stubGlobal("navigator", copied === null && !refusal ? {} : { clipboard: { readText } });
}

/** The Paste button, mounted, with what it typed on the computer. */
function pasteButton() {
  const typed = [];
  const button = bareMount(MercbotPasteButton, { chatId: "9", onType: (text) => typed.push(["typed", text]) });
  return { setup: button.setup, typed, unmount: button.unmount };
}

beforeEach(() => {
  pastes.asked = [];
  pastes.answers = [];
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
});

describe("what a paste types", () => {
  it("types each plain character with its own key", () => {
    expect(keysymsOf("Hi! 2~")).toEqual([0x48, 0x69, 0x21, 0x20, 0x32, 0x7e]);
  });

  it("types a line end as Return, a Windows or old Mac line end as one Return, and a tab as Tab", () => {
    expect(keysymsOf("a\nb\r\nc\rd\te")).toEqual([0x61, 0xff0d, 0x62, 0xff0d, 0x63, 0xff0d, 0x64, 0xff09, 0x65]);
  });

  it("keeps every character of a paste for the computer's browser, each line end as one", () => {
    expect(readPaste("café 👍🏽 ok\r\nΣ")).toEqual({ text: "café 👍🏽 ok\nΣ", characters: 12, leftOut: false, tooLong: "" });
  });

  it("finds the characters the computer can't type and what's left without them", () => {
    expect(readPaste("café 👍🏽 ok\r\nΣ", { typed: true })).toEqual({ text: "caf  ok\n", characters: 8, leftOut: true, tooLong: "" });
    expect(readPaste("plain\ttext", { typed: true })).toEqual({ text: "plain\ttext", characters: 10, leftOut: false, tooLong: "" });
  });

  it("says how many characters a paste over 20,000 has, and allows 20,000", () => {
    expect(readPaste("x".repeat(23481)).tooLong).toBe("That's 23,481 characters; the most you can paste is 20,000.");
    expect(readPaste("😀".repeat(20000)).tooLong).toBe("");
  });

  it("says how many characters a typed paste over 5,000 has, and allows 5,000", () => {
    expect(readPaste("x".repeat(6200), { typed: true }).tooLong).toBe("That's 6,200 characters; the most you can paste outside the computer's browser is 5,000.");
    expect(readPaste("x".repeat(5000), { typed: true }).tooLong).toBe("");
  });

  it("presses and lets go of each key on the computer's screen, which lets a watching screen type only for it", () => {
    const sent = [];
    const rfb = { viewOnly: true, sendKey(keysym, code, down) { sent.push([keysym, code, down, this.viewOnly]); } };
    typeOn(rfb, "a\n");
    expect([sent, rfb.viewOnly]).toEqual([[[0x61, "", undefined, false], [0xff0d, "", undefined, false]], true]);
  });
});

describe("the Paste button", () => {
  it("sends what was copied to the server, which puts it into the computer's browser, and types nothing", async () => {
    clipboard("Café 😀 中文\r\nok");
    const { setup, typed } = pasteButton();
    await setup.paste();
    expect([pastes.asked, typed, setup.box]).toEqual([[["9", { text: "Café 😀 中文\nok" }]], [], false]);
  });

  it("types plain text itself when another window is in front of the computer's browser, after the server's word", async () => {
    clipboard("Hello\nthere");
    pastes.answers = [NOT_IN_FRONT()];
    const { setup, typed } = pasteButton();
    await setup.paste();
    expect([pastes.asked, typed, setup.box]).toEqual([
      [["9", { text: "Hello\nthere" }], ["9", { text: "Hello\nthere", typed: true }]], [["typed", "Hello\nthere"]], false
    ]);
  });

  it("names the characters it can't type before typing anything, and Paste the rest types the rest", async () => {
    clipboard("Café 😀 menu");
    pastes.answers = [NOT_IN_FRONT()];
    const { setup, typed } = pasteButton();
    await setup.paste();
    expect([setup.box, setup.notice, pastes.asked.length, typed]).toEqual([true, LEFT_OUT, 1, []]);
    await setup.send();
    expect([pastes.asked.at(-1), typed]).toEqual([["9", { text: "Caf  menu", typed: true }], [["typed", "Caf  menu"]]]);
  });

  it("says a paste over 5,000 characters is too long to type, in the box, and types nothing", async () => {
    clipboard("x".repeat(6200));
    pastes.answers = [NOT_IN_FRONT()];
    const { setup, typed } = pasteButton();
    await setup.paste();
    expect([setup.box, setup.notice, pastes.asked.length, typed]).toEqual([
      true, "That's 6,200 characters; the most you can paste outside the computer's browser is 5,000.", 1, []
    ]);
    await setup.send();
    expect([pastes.asked.length, typed], "Send still refuses it").toEqual([1, []]);
  });

  it("opens the Paste here box when the browser refuses to read the clipboard, and sends nothing", async () => {
    clipboard("", new DOMException("Read permission denied.", "NotAllowedError"));
    const { setup, typed } = pasteButton();
    await setup.paste();
    expect([setup.box, setup.text, setup.notice, pastes.asked, typed]).toEqual([true, "", "", [], []]);
  });

  it("opens the Paste here box when the browser can't read the clipboard at all", async () => {
    clipboard(null);
    const { setup } = pasteButton();
    await setup.paste();
    expect(setup.box).toBe(true);
  });

  it("sends what's pasted into the box when the person sends it", async () => {
    clipboard(null);
    const { setup, typed } = pasteButton();
    await setup.paste();
    setup.text = "From my phone 📱";
    await setup.send();
    expect([pastes.asked, typed, setup.box]).toEqual([[["9", { text: "From my phone 📱" }]], [], false]);
  });

  it("says a paste over 20,000 characters is too long, in the box, and sends nothing", async () => {
    clipboard("x".repeat(23481));
    const { setup, typed } = pasteButton();
    await setup.paste();
    expect([setup.box, setup.notice, pastes.asked, typed]).toEqual([
      true, "That's 23,481 characters; the most you can paste is 20,000.", [], []
    ]);
    await setup.send();
    expect([pastes.asked, typed], "Send still refuses it").toEqual([[], []]);
  });

  it("says why the server refused, and types nothing", async () => {
    clipboard("Hello");
    pastes.answers = [Promise.reject(Object.assign(new Error("Only the person in control of the computer can paste into it. Take over first."), {
      status: 409, code: "computer_not_in_control"
    }))];
    const { setup, typed } = pasteButton();
    await setup.paste();
    await promiseSteps();
    expect([setup.box, setup.notice, typed]).toEqual([true, "Only the person in control of the computer can paste into it. Take over first.", []]);
  });

  it("offers nothing to send from an empty box", async () => {
    clipboard("");
    const { setup, typed } = pasteButton();
    await setup.paste();
    await setup.send();
    expect([setup.box, pastes.asked, typed]).toEqual([true, [], []]);
  });
});

describe("Paste in the live view of a chat's computer", () => {
  const view = async (props) => (await rendered(MercbotLiveView, { chatId: "9", ...props })).html;
  const pasteButtons = (html) => [...html.matchAll(/<button[^>]*aria-label="Paste into the computer"/gu)].length;

  it("is offered to the person in control, beside Hand back", async () => {
    const html = await view({ inControl: true });
    expect(pasteButtons(html)).toBe(1);
  });

  it("isn't offered to someone watching", async () => {
    expect(pasteButtons(await view({ inControl: false }))).toBe(0);
  });

  it("is offered on the small picture once the person has taken over, and not while they watch", async () => {
    expect([pasteButtons(await view({ inControl: true, minimised: true })), pasteButtons(await view({ inControl: false, minimised: true }))]).toEqual([1, 0]);
  });
});
