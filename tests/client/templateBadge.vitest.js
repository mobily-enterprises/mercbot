import { describe, expect, it } from "vitest";
import TemplateTested from "../../src/components/templates/TemplateTested.vue";
import { testedBadge, testedMeaning } from "../../src/components/templates/templatesApi.js";
import { elements, rendered } from "./ssrRendered.js";

// A template's tested badge (D-43, D-79), as the gallery, its page and the preview before Add bot write it: the day
// its end-to-end check passed, in the person's own way of writing dates (a template with no passing check has none).
describe("a template's tested badge", () => {
  it("names the day the check passed", () => {
    expect(testedBadge({ tested: "2026-11-12" })).toBe("Tested Nov 12, 2026");
  });

  it("says what the check means", () => {
    expect(testedMeaning()).toBe(
      "The Mercbot team checked this bot end to end: it gets to work on what you ask, asks only what it needs, and makes no routine and sends nothing without a yes."
    );
  });

  // Zones a whole day apart, at both ends of the clock (UTC-11, UTC+14): the badge's day is a date, not a moment.
  it("names the same day wherever the person is", () => {
    // The zone the run had, put back after: unset stays unset, as `process.env.TZ = undefined` would set "undefined".
    const before = process.env.TZ;
    try {
      for (const zone of ["Pacific/Pago_Pago", "Pacific/Kiritimati"]) {
        process.env.TZ = zone;
        expect(testedBadge({ tested: "2026-11-12" })).toBe("Tested Nov 12, 2026");
      }
    } finally {
      if (before === undefined) delete process.env.TZ;
      else process.env.TZ = before;
    }
  });

  // Without a passing check for how the template and Mercbot are now there is no badge at all, wherever it shows (D-79).
  it("shows nothing for a template with no passing check", async () => {
    for (const template of [{ tested: null }, {}]) {
      expect(elements((await rendered(TemplateTested, { template })).html, /data-tested-badge/u)).toEqual([]);
    }
    expect(elements((await rendered(TemplateTested, { template: { tested: "2026-11-12" } })).html, /data-tested-badge/u)).toHaveLength(1);
  });
});
