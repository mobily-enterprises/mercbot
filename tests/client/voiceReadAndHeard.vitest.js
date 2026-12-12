import { beforeEach, describe, expect, it, vi } from "vitest";
import { stubGlobalForFile } from "./fileGlobals.js";

// Voice in the browser (voice.js): what a reply is read aloud as, and what is heard while listening. There's no
// browser: its speech recognition and speech synthesis are stand-ins on the window that note what Mercbot gives them
// and send the events the browser would.

/** The browser's recognition: the last one made is `heard.recognition`, and the test sends its events. */
const heard = vi.hoisted(() => ({ recognition: null }));
class FakeRecognition {
  constructor() {
    this.started = 0;
    heard.recognition = this;
  }

  start() { this.started += 1; }
  stop() {}
  abort() {}
}
// The browser's synthesis: what it was told, in order, and the voices it has.
const synthesis = { told: [], voices: [], cancel() { this.told.push(["cancel"]); }, speak(utterance) { this.told.push(["speak", utterance]); }, getVoices() { return this.voices; } };
class FakeUtterance {
  constructor(text) { this.text = text; }
}
const page = { SpeechRecognition: FakeRecognition, speechSynthesis: synthesis };
stubGlobalForFile("window", page);
stubGlobalForFile("SpeechSynthesisUtterance", FakeUtterance);
const { listen, speak, voiceSupported } = await import("../../src/components/mercbot/voice.js");

beforeEach(() => {
  page.speechSynthesis = synthesis;
  Object.assign(synthesis, { told: [], voices: [] });
});

/** What `text` is read aloud as. */
function readAloud(text) {
  speak(text, { lang: "en-GB", voiceName: "", onEnd: () => {} });
  return synthesis.told.find(([what]) => what === "speak")[1].text;
}

/** A result list as the browser sends it: each [words, isFinal]. */
const results = (resultIndex, ...lines) => ({
  resultIndex,
  results: lines.map(([words, isFinal]) => Object.assign([{ transcript: words }], { isFinal }))
});

/** A listening session, what it passed on noted. */
function listening() {
  const said = [];
  const session = listen({
    lang: "en-GB",
    onText: (finalText, interim) => said.push(["text", finalText, interim]),
    onEnd: (finalText) => said.push(["end", finalText]),
    onError: (event) => said.push(["error", event.error])
  });
  return { said, session, recognition: heard.recognition };
}

describe("a reply read aloud", () => {
  it("reads a code block as \"(code)\"", () => {
    expect(readAloud("Run this:\n```\nnpm test\n```\nthen tell me.")).toBe("Run this: (code) then tell me.");
  });

  it("reads a link as its words", () => {
    expect(readAloud("See [the weekly plan](https://example.com/plan) first.")).toBe("See the weekly plan first.");
  });

  it("reads a bare address as \"a link\"", () => {
    expect(readAloud("It's at https://example.com/plan?week=3 now.")).toBe("It's at a link now.");
  });

  it("drops mentions", () => {
    expect(readAloud("<@bot:7> and <@person:3>, done. <@everyone>")).toBe("and , done.");
  });

  it("drops Markdown's marks", () => {
    expect(readAloud("# Plan\n> **Bold** _then_ `x` | y")).toBe("Plan Bold then x y");
  });

  it("stops what it was reading before it reads the reply", () => {
    readAloud("Hello");
    expect(synthesis.told.map(([what]) => what)).toEqual(["cancel", "speak"]);
  });

  it("reads in the chosen voice, language and pace", () => {
    const chosen = { name: "Daniel", lang: "en-GB" };
    synthesis.voices = [{ name: "Amélie", lang: "fr-FR" }, { name: "Samantha", lang: "en-US" }, chosen];
    speak("Hello", { lang: "en-GB", voiceName: "Daniel", rate: 1.25, onEnd: () => {} });
    const utterance = synthesis.told[1][1];
    expect([utterance.voice, utterance.lang, utterance.rate]).toEqual([chosen, "en-GB", 1.25]);
  });

  it("leaves the browser's own voice when the chosen one isn't for the language", () => {
    synthesis.voices = [{ name: "Amélie", lang: "fr-FR" }];
    speak("Hello", { lang: "en-GB", voiceName: "Amélie", onEnd: () => {} });
    expect(synthesis.told[1][1].voice).toBe(undefined);
  });

  it("says it has ended once read, and when the browser couldn't read it", () => {
    const ended = [];
    speak("Hello", { lang: "en-GB", voiceName: "", onEnd: () => ended.push("read") });
    synthesis.told[1][1].onend();
    speak("Hello", { lang: "en-GB", voiceName: "", onEnd: () => ended.push("failed") });
    synthesis.told[3][1].onerror();
    expect(ended).toEqual(["read", "failed"]);
  });

  it("ends at once where the browser can't speak", () => {
    page.speechSynthesis = undefined;
    const ended = [];
    speak("Hello", { lang: "en-GB", voiceName: "", onEnd: () => ended.push("ended") });
    expect(ended).toEqual(["ended"]);
  });
});

describe("listening", () => {
  it("is offered where the browser recognises speech", () => {
    expect(voiceSupported()).toBe(true);
  });

  it("starts the browser's recognition in the language given, continuous, with words as they are heard", () => {
    const { recognition } = listening();
    expect([recognition.lang, recognition.continuous, recognition.interimResults, recognition.started]).toEqual(["en-GB", true, true, 1]);
  });

  it("keeps the final words apart from the words still being heard", () => {
    const { said, recognition } = listening();
    recognition.onresult(results(0, ["Book a table ", true], ["for tw", false]));
    expect(said).toEqual([["text", "Book a table ", "for tw"]]);
  });

  it("adds each new final result to the words heard before", () => {
    const { said, recognition } = listening();
    recognition.onresult(results(0, ["Book a table ", true]));
    recognition.onresult(results(1, ["Book a table ", true], ["for two", true]));
    expect(said.at(-1)).toEqual(["text", "Book a table for two", ""]);
  });

  it("passes the final words on when it ends", () => {
    const { said, recognition } = listening();
    recognition.onresult(results(0, ["Book a table", true]));
    recognition.onend();
    expect(said.at(-1)).toEqual(["end", "Book a table"]);
  });

  it("takes silence and a stop as no error", () => {
    const { said, recognition } = listening();
    recognition.onerror({ error: "no-speech" });
    recognition.onerror({ error: "aborted" });
    expect(said).toEqual([]);
  });

  it("passes on any other error", () => {
    const { said, recognition } = listening();
    recognition.onerror({ error: "not-allowed" });
    expect(said).toEqual([["error", "not-allowed"]]);
  });
});
