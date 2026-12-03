import { describe, expect, it } from "vitest";
import { rendered } from "./ssrRendered.js";

// A bot's template tag beside its name says what job it was made for (D-98). The library's General helper has none, so
// its tag "general" beside every such bot says nothing: it shows only where it opens the bot's Instructions (its card),
// or once the bot has additions of its own. Any other template's tag shows everywhere.
const { default: MercbotTemplateTag } = await import("../../src/components/mercbot/MercbotTemplateTag.vue");

const general = { id: "7", name: "Milo", template: { tag: "general", source: "library", description: "An all-round helper." }, hasAdditions: false };
const meals = { ...general, template: { tag: "meals", source: "library", description: "Plans the week's dinners." } };

describe("a bot's template tag", () => {
  it("is left out for the General helper in lists and headers", async () => {
    expect((await rendered(MercbotTemplateTag, { bot: general, tooltip: false })).html).toBe("<!---->");
    expect((await rendered(MercbotTemplateTag, { bot: general })).text).toBe("");
  });

  it("shows for the General helper on its card, where it opens the Instructions, and once it has additions", async () => {
    expect((await rendered(MercbotTemplateTag, { bot: general, action: true, tooltip: false })).text).toBe("general");
    expect((await rendered(MercbotTemplateTag, { bot: { ...general, hasAdditions: true }, tooltip: false })).text).toBe("general +");
  });

  it("shows for the General helper where a sentence or a preview names it", async () => {
    expect((await rendered(MercbotTemplateTag, { bot: general, named: true, tooltip: false })).text).toBe("general");
  });

  it("shows any other template's tag", async () => {
    expect((await rendered(MercbotTemplateTag, { bot: meals, tooltip: false })).text).toBe("meals");
  });
});
