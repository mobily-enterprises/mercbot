import { describe, expect, it } from "vitest";
import { carriedEffects } from "../../src/components/apps/appRuntime.js";

// A dialog's button whose script refused (the quality pass, 2026-12-06): Calendar's Change closes its dialog first, then
// asks the layer; a refusal the script marks (`keepDialog`, runtime.js) keeps the dialog open with what was typed, and its
// words stay on screen as a failure's do; one that went through closes it as its steps say.
describe("a button's effects as the screen carries them out", () => {
  it("keep its dialog open when its script refused, saying why as a failure", () => {
    const refused = "Google Calendar didn't take the change, so nothing changed: the event was deleted there.";
    expect(carriedEffects({ effects: [{ closeDialog: "change" }, { notify: refused }, { keepDialog: true }] })).toEqual({ effects: [{ notify: refused }], refused: true });
  });

  it("close its dialog when it went through", () => {
    const done = { effects: [{ closeDialog: "change" }, { notify: "Changed here and in Google Calendar." }] };
    expect(carriedEffects(done)).toEqual({ effects: done.effects, refused: false });
    expect(carriedEffects({})).toEqual({ effects: [], refused: false });
  });
});
