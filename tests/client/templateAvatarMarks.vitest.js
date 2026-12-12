import { describe, expect, it, vi } from "vitest";
import { elements, rendered, wordsIn } from "./ssrRendered.js";

// A template's bot with its creator's mark (TemplateAvatar.vue): the Mercbot mark on the team's templates, a person's
// initial on the bots they share, named "By <creator>"; its face holds still unless a state brings it to life. The
// bot's face is a stand-in that shows what it was given.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", async () => {
  const { h } = await import("vue");
  return {
    default: {
      props: ["bot", "size", "state", "still"],
      setup: (props) => () => h("i", { "data-face": `${props.bot.id} ${props.bot.name} ${props.size} ${props.state} ${props.still ? "still" : "moving"}` })
    }
  };
});
const { default: TemplateAvatar } = await import("../../src/components/templates/TemplateAvatar.vue");
const { default: iconUrl } = await import("../../favicon.svg");

const PANTRY = { slug: "weekly-meal-planner", name: "Pantry", color: "#2E7D32", shape: "cloud", creator: "the Mercbot team", team: true };
const SHARED = { slug: "anna-garden", name: "Sprout", color: "#1565C0", shape: "cloud", creator: "anna", team: false };

/** The mark over the face's lower right: its title, its picture's address, and its words. */
async function markOf(template, props = {}) {
  const { html } = await rendered(TemplateAvatar, { template, ...props });
  const creator = /class="mb-tavatar__creator"/u;
  return { title: elements(html, creator)[0]?.title, picture: elements(html, /<img/u)[0]?.src ?? null, words: wordsIn(html, creator)[0], html };
}

describe("a template's creator's mark", () => {
  it("is the Mercbot mark on a Mercbot team template", async () => {
    const { picture, words } = await markOf(PANTRY);
    expect([picture, words]).toEqual([iconUrl, ""]);
  });

  it("is the creator's initial, in capitals, on a person's shared bot", async () => {
    const { picture, words } = await markOf(SHARED);
    expect([picture, words]).toEqual([null, "A"]);
  });

  it("is \"?\" on a shared bot with no creator", async () => {
    const { words } = await markOf({ ...SHARED, creator: "" });
    expect(words).toBe("?");
  });

  it("is \"?\" on a shared bot whose creator is only spaces", async () => {
    const { words } = await markOf({ ...SHARED, creator: "   " });
    expect(words).toBe("?");
  });

  it("is named By and its creator", async () => {
    const { title } = await markOf(SHARED);
    expect(title).toBe("By anna");
  });
});

describe("a template's bot's face", () => {
  it("holds still when given no state", async () => {
    const { html } = await markOf(PANTRY, { size: 40 });
    expect(elements(html, /data-face/u)[0]["data-face"]).toBe("template-weekly-meal-planner Pantry 40 idle still");
  });

  it("comes to life when given a state", async () => {
    const { html } = await markOf(PANTRY, { state: "hover" });
    expect(elements(html, /data-face/u)[0]["data-face"]).toBe("template-weekly-meal-planner Pantry 72 hover moving");
  });
});
