import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// The page for an address Mercbot doesn't have says so in plain words, what to do, and its button names where it goes:
// Mercbot's start page, which opens the person's home.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: () => "/" }) }));
// Open Mercbot is the dark pill, a RouterLink: drawn here as the link it renders, without a router.
vi.mock("vue-router", async (original) => {
  const { defineComponent, h } = await import("vue");
  const RouterLink = defineComponent({ props: { to: { type: [String, Object], required: true } }, setup: (props, { slots }) => () => h("a", { href: String(props.to) }, slots.default?.()) });
  return { ...(await original()), RouterLink, useLink: () => ({ href: { value: "/" }, navigate: () => {}, isActive: { value: false }, isExactActive: { value: false } }) };
});
const { default: NotFound } = await import("../../src/views/NotFound.vue");

describe("the page for an address Mercbot doesn't have", () => {
  it("says there's nothing there, what to do, and Open Mercbot", async () => {
    const { text } = await rendered(NotFound);
    expect(text).toBe("Page not found There's nothing at this address. Check the link, or open Mercbot and find it from there. Open Mercbot");
  });
});
