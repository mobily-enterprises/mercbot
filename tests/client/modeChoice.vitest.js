import { afterEach, describe, expect, it } from "vitest";
import MercbotModeChoice from "../../src/components/mercbot/MercbotModeChoice.vue";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { attributes, rendered } from "./ssrRendered.js";

// The setup's question Amazing! or Classic (MercbotModeChoice.vue, D-322): a choice is kept on this device
// (shellPreferences `mode`), said to the setup (`chosen`), and the chosen button is the one pressed.
afterEach(() => {
  shellPreferences.mode = "";
});

/** Each choice's `data-mode` and `aria-pressed`, as drawn. */
const pressed = (html) => [...html.matchAll(/<button([^>]*)>/gu)].map(([, opening]) => attributes(opening)).map((button) => [button["data-mode"], button["aria-pressed"]]);

describe("Amazing! or Classic", () => {
  it("keeps Classic on this device, says it was chosen, and shows Classic alone as pressed", async () => {
    shellPreferences.mode = "";
    const chosen = [];
    const { html } = await rendered(MercbotModeChoice, { onChosen: (mode) => chosen.push(mode) }, (setup) => setup.choose("classic"));
    expect([shellPreferences.mode, chosen, pressed(html)]).toEqual(["classic", ["classic"], [["amazing", "false"], ["classic", "true"]]]);
  });

  it("presses neither while this device hasn't chosen", async () => {
    shellPreferences.mode = "";
    const { html } = await rendered(MercbotModeChoice);
    expect(pressed(html)).toEqual([["amazing", "false"], ["classic", "false"]]);
  });
});
