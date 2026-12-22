import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// The page for an address Mercbot doesn't have says so in plain words, what to do, and its button names where it goes:
// Mercbot's start page, which opens the person's home. A home's address the person isn't in (another person's home,
// or none) says so, as a home, and offers their own homes; it never says whether that home exists.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: () => "/" }) }));
// Open Mercbot is the dark pill, a RouterLink: drawn here as the link it renders, without a router.
const route = vi.hoisted(() => ({ path: "/nowhere" }));
vi.mock("vue-router", async (original) => {
  const { defineComponent, h } = await import("vue");
  const RouterLink = defineComponent({ props: { to: { type: [String, Object], required: true } }, setup: (props, { slots }) => () => h("a", { href: String(props.to) }, slots.default?.()) });
  return { ...(await original()), RouterLink, useRoute: () => route, useLink: () => ({ href: { value: "/" }, navigate: () => {}, isActive: { value: false }, isExactActive: { value: false } }) };
});
const { default: NotFound } = await import("../../src/views/NotFound.vue");

describe("the page for an address Mercbot doesn't have", () => {
  it("says there's nothing there, what to do, and Open Mercbot", async () => {
    route.path = "/nowhere";
    const { text } = await rendered(NotFound);
    expect(text).toBe("Page not found There's nothing at this address. Check the link, or open Mercbot and find it from there. Open Mercbot");
  });

  it("says a home's address isn't one of the person's homes, and offers theirs", async () => {
    route.path = "/w/rossi/apps";
    const { text } = await rendered(NotFound);
    expect(text).toBe("You're not in this home There's no home of yours at this address. If someone shared it with you, ask them to invite you. Go to your homes");
  });
});
