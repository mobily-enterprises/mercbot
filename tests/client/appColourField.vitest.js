import { describe, expect, it } from "vitest";
import AppColourField from "../../src/components/apps/AppColourField.vue";
import { elements, rendered } from "./ssrRendered.js";

// A colour field (AppColourField.vue, D-334): a swatch for each of the palette's colours, the one chosen checked; tapping
// a swatch chooses it, tapping the chosen one again clears the field unless it is required, and a read-only field takes
// no tap. "gray" is grey by its other name: shown as Grey, with one grey swatch. Each tap is a press of the swatch.

/** The field holding `modelValue`, with `taps` pressed in turn: what it said to change to, and its swatches drawn. */
async function field(modelValue, taps = [], more = {}) {
  const said = [];
  const { html } = await rendered(AppColourField, { label: "Colour", modelValue, ...more, "onUpdate:modelValue": (value) => said.push(value) }, (setup) => {
    for (const name of taps) setup.pick(name);
  });
  const swatches = elements(html, /role="radio"/u).map((swatch) => [swatch["aria-label"], swatch["aria-checked"]]);
  return { said, swatches, checked: swatches.filter(([, on]) => on === "true").map(([name]) => name) };
}

describe("a colour field", () => {
  it("chooses the colour tapped", async () => {
    expect((await field(null, ["teal"])).said).toEqual(["teal"]);
  });

  it("clears the field when the chosen colour is tapped again", async () => {
    expect((await field("teal", ["teal"])).said).toEqual([null]);
  });

  it("keeps a required field's colour when it is tapped again", async () => {
    expect((await field("teal", ["teal"], { required: true })).said).toEqual(["teal"]);
  });

  it("takes no tap while read-only", async () => {
    expect((await field("teal", ["red", "teal"], { readonly: true })).said).toEqual([]);
  });

  it("shows a stored gray checked as Grey, with one grey swatch", async () => {
    const { swatches, checked } = await field("gray");
    expect([checked, swatches.filter(([name]) => /^gr[ae]y$/iu.test(name)).length]).toEqual([["Grey"], 1]);
  });

  it("clears a stored gray when Grey is tapped", async () => {
    expect((await field("gray", ["grey"])).said).toEqual([null]);
  });
});
