import { describe, expect, it } from "vitest";
import { turnOffFieldAutocomplete } from "../../src/components/mercbot/fieldAutocomplete.js";

// No form offers the browser's memory of what was typed elsewhere (the owner, 22 Nov: "Disable browser autocomplete ...
// for EVERY FORM", src/main.js): a text field or text area with no autocomplete of its own gets "off" as it's focused;
// one that names its own (an email, a one-time code) keeps it, so password managers still fill sign-in. The page is an
// EventTarget and the fields stand-ins holding their attributes.

/** A field as the page has it: its tag and attributes. */
function field(tagName, attributes = {}) {
  const held = new Map(Object.entries(attributes));
  return {
    tagName,
    attributes: held,
    hasAttribute: (name) => held.has(name),
    setAttribute: (name, value) => held.set(name, String(value))
  };
}

/** `target` focused on a page that turned the browser's memory off. */
function focus(target) {
  const page = new EventTarget();
  turnOffFieldAutocomplete(page);
  const event = new Event("focusin");
  Object.defineProperty(event, "target", { value: target });
  page.dispatchEvent(event);
  return Object.fromEntries(target.attributes);
}

describe("a field focused on the page", () => {
  it("gets autocomplete off when it names none, as a text field or a text area", () => {
    expect([focus(field("INPUT", { type: "text" })), focus(field("TEXTAREA"))]).toEqual([
      { type: "text", autocomplete: "off" },
      { autocomplete: "off" }
    ]);
  });

  it("keeps the autocomplete it names, so sign-in is still filled", () => {
    expect([focus(field("INPUT", { autocomplete: "email" })), focus(field("INPUT", { autocomplete: "one-time-code" }))]).toEqual([
      { autocomplete: "email" },
      { autocomplete: "one-time-code" }
    ]);
  });

  it("leaves anything that isn't a text field or text area as it is", () => {
    expect([focus(field("BUTTON")), focus(field("SELECT"))]).toEqual([{}, {}]);
  });
});
