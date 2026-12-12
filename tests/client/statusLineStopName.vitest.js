import { describe, expect, it } from "vitest";
import MercbotStatusLine from "../../src/components/mercbot/MercbotStatusLine.vue";
import { elements, rendered } from "./ssrRendered.js";

// Stop on a chat's working line (D-172) is named for what it stops: when no bot working has a name to give it, it says
// it stops the work.
describe("Stop on the working line", () => {
  it("is named Stop the work when no working bot has a name", async () => {
    const { html } = await rendered(MercbotStatusLine, { status: "Thinking it over", faces: [], stoppable: true });
    expect(elements(html, /mb-status__stop/u).map((stop) => stop["aria-label"])).toEqual(["Stop the work"]);
  });
});
