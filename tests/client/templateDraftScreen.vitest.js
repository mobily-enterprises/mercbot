import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { PLACE_ALERT, buttonNamed, childrenIn, elements, keepsFocus, rendered, textOf, wordsIn } from "./ssrRendered.js";

// The draft screen (MercbotTemplateDraft.vue) while a draft is written and when it couldn't be: the shape of the template
// while Mercbot writes it, the failure in place with Try again, the fields and buttons keeping the keyboard's focus while
// a call runs, and the request box named by the words beside it. The drafting route is a stand-in the test settles.
const server = vi.hoisted(() => ({ draft: null }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { draftTemplate: () => server.draft } }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: async () => ({ templates: [] }) } }));
// Each word diff the screen works out, by the part's text after the change.
const diffed = vi.hoisted(() => []);
vi.mock("../../src/components/mercbot/templateDraft.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, wordDiff: (before, after) => (diffed.push(after), real.wordDiff(before, after)) };
});

const { default: MercbotTemplateDraft } = await import("../../src/components/mercbot/MercbotTemplateDraft.vue");

const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const DRAFT = {
  tag: "garden",
  description: "Keeps the garden watered.",
  greeting: "Hi {firstName}, I'll keep your garden watered.",
  instructions: "You keep the garden watered. Ask before buying anything.",
  skills: [{ name: "Getting started", description: "What to know first.", instructions: "- Plants: which ones they have." }]
};
const FROM_BOT = { purpose: "from-bot", bot: { id: "7", name: "Chef" }, saveLabel: "Save" };
const EDIT = { purpose: "edit", start: DRAFT, templateId: "4", saveLabel: "Save" };
const waiting = () => new Promise(() => {});

beforeEach(() => {
  server.draft = null;
  diffed.length = 0;
});

describe("drafting a template from a bot", () => {
  it("shows the template's shape while Mercbot writes it, and says so as it starts", async () => {
    server.draft = waiting();
    const { html, text } = await rendered(MercbotTemplateDraft, FROM_BOT, (setup) => { setup.foldChanged(); });
    // Said to be loading: the words a screen reader hears, then the template's shape, hidden from it.
    expect(childrenIn(html, /aria-busy="true"/u).map((child) => (child["aria-hidden"] === "true" ? "hidden" : child.role))).toEqual(["status", "hidden"]);
    expect(html).toMatch(/<p class="mb-tdraft__state" role="status">Drafting a template from Chef…<\/p>/u);
    expect(text).not.toContain("Try again");
  });

  it("says it couldn't be written in place, once, with Try again", async () => {
    server.draft = Promise.reject(OFFLINE);
    server.draft.catch(() => {});
    const { html, text } = await rendered(MercbotTemplateDraft, FROM_BOT, (setup) => setup.foldChanged());
    expect(html).toMatch(PLACE_ALERT);
    expect(wordsIn(html, /role="alert"/u)).toEqual(["The draft couldn't be written. Couldn't reach Mercbot. Check your connection and try again. Try again"]);
    expect(text.split("The draft couldn't be written.").length - 1, "said once").toBe(1);
    expect(elements(html, /aria-busy="true"/u), "no longer loading").toEqual([]);
  });
});

describe("the draft screen while a call runs", () => {
  it("keeps Draft it and the sentence box focusable, marked unavailable, while Mercbot drafts", async () => {
    server.draft = waiting();
    const { html } = await rendered(MercbotTemplateDraft, { purpose: "new", saveLabel: "Save and use" }, (setup) => {
      setup.describe = "plan our dinners";
      setup.draftIt();
    });
    expect(keepsFocus(buttonNamed(html, "Drafting…"))).toEqual(["enabled", "true"]);
    const [box] = elements(html, /id="mb-tdraft-describe"/u);
    expect(["disabled" in box, "readonly" in box]).toEqual([false, true]);
  });

  it("keeps Ask for changes and every field focusable while the change is written", async () => {
    server.draft = waiting();
    const { html } = await rendered(MercbotTemplateDraft, EDIT, (setup) => {
      setup.request = "Add the pond.";
      setup.askForChanges();
    });
    expect(keepsFocus(buttonNamed(html, "Changing…"))).toEqual(["enabled", "true"]);
    // Each field, not a growing text area's hidden sizing copy (Vuetify's v-textarea__sizer).
    const fields = elements(html, /^<(input|textarea)\b(?![^>]*type="checkbox")(?![^>]*v-textarea__sizer)/u);
    expect(fields.length).toBe(7);
    expect(fields.filter((field) => "disabled" in field || !("readonly" in field)).map((field) => field.id)).toEqual([]);
  });

  it("keeps Save focusable, marked unavailable, while it saves", async () => {
    const { html } = await rendered(MercbotTemplateDraft, { ...EDIT, saving: true });
    expect(keepsFocus(buttonNamed(html, "Saving…"))).toEqual(["enabled", "true"]);
  });
});

// Every part of the draft is Vuetify's field (docs/ui-style.md, section 6), outlined, with its own border and focused
// outline, and a part with a problem its error state: never a bare browser box.
describe("the draft's parts", () => {
  it("are each Vuetify's outlined field, a part with a problem in its error state", async () => {
    const { html } = await rendered(MercbotTemplateDraft, EDIT, (setup) => setup.state.refuse([{ field: "tag", text: "Pick another tag." }]));
    const fields = elements(html, /^<(input|textarea)\b(?![^>]*type="checkbox")(?![^>]*v-textarea__sizer)/u);
    expect(fields.map((field) => [field.id, field.class.split(/\s+/u).includes("v-field__input")])).toEqual([
      ["mb-tdraft-tag", true],
      ["mb-tdraft-description", true],
      ["mb-tdraft-greeting", true],
      ["mb-tdraft-instructions", true],
      ["mb-tdraft-skills-0-description", true],
      ["mb-tdraft-skills-0-instructions", true],
      ["mb-tdraft-request", true]
    ]);
    expect(html.match(/<div class="v-field [^"]*v-field--variant-outlined[^"]*"/gu)?.length).toBe(7);
    expect(html.match(/<div class="v-field [^"]*v-field--error[^"]*"/gu)?.length).toBe(1);
  });

  // Quality pass: a screen reader hears why a part is wrong where it hears that it is, a skill's part as the template's.
  it("are each described by their problem, a skill's part as the template's own", async () => {
    const problems = [{ field: "tag", text: "Pick another tag." }, { field: "skills.0.instructions", text: "Say what it needs to know." }];
    const { html } = await rendered(MercbotTemplateDraft, EDIT, (setup) => setup.state.refuse(problems));
    const described = (id) => {
      const [field] = elements(html, new RegExp(`id="${id}"`, "u"));
      const hint = new RegExp(`<p id="${field["aria-describedby"]}"[^>]*>([\\s\\S]*?)</p>`, "u").exec(html)?.[1] || "";
      return [field["aria-invalid"], textOf(hint)];
    };
    expect([described("mb-tdraft-tag"), described("mb-tdraft-skills-0-instructions")])
      .toEqual([["true", "Pick another tag."], ["true", "Say what it needs to know."]]);
  });
});

describe("Ask for changes", () => {
  it("is named by the words above it, not by a different hidden label", async () => {
    const { html } = await rendered(MercbotTemplateDraft, EDIT);
    const [box] = elements(html, /id="mb-tdraft-request"/u);
    expect(box["aria-label"]).toBe(undefined);
    expect(html).toMatch(/<label for="mb-tdraft-request" class="mb-tdraft__question">Ask for changes<\/label>/u);
  });
});

describe("typing in the draft after a change", () => {
  // The screen draws each changed long part's diff (diffOf) on every render, and it renders again with each key typed.
  const SHOWN = ["greeting", "instructions"];
  const render = (setup) => SHOWN.forEach((path) => setup.diffOf(path));

  it("works out again only the diff of the part typed in", async () => {
    server.draft = Promise.resolve({ draft: { ...DRAFT, greeting: "Hello {firstName}!", instructions: "You keep the garden and the pond watered." } });
    const page = bareMount(MercbotTemplateDraft, EDIT);
    page.setup.request = "Add the pond.";
    await page.setup.askForChanges();
    render(page.setup);
    expect(diffed).toEqual(["Hello {firstName}!", "You keep the garden and the pond watered."]);
    diffed.length = 0;
    page.setup.state.edit("description", "Keeps the garden and the pond watered.");
    render(page.setup);
    expect(diffed, "typing in a part with no diff").toEqual([]);
    page.setup.state.edit("instructions", "You keep the garden and the pond watered daily.");
    render(page.setup);
    expect(diffed, "typing in the instructions").toEqual(["You keep the garden and the pond watered daily."]);
    expect(page.setup.diffOf("instructions").map((bit) => [bit.change, bit.text])).toEqual([["kept", "You keep the garden "], ["removed", "watered. Ask before buying anything."], ["added", "and the pond watered daily."]]);
    page.unmount();
  });
});
