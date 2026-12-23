import { describe, expect, it } from "vitest";
import MercbotTourCard from "../../src/components/mercbot/tour/MercbotTourCard.vue";
import { cardFor } from "../../src/components/mercbot/tour/appsTourSteps.js";
import { attributes, rendered, textOf } from "./ssrRendered.js";

// The apps tour's card (D-278) as the person's screen reader and keyboard meet it: a dialog named by its title and
// described by its words that leaves the page around it reachable (not modal), its step, its buttons with the main one
// last, a polite live region saying each card, and its place beside the control it shows, or at the foot of a phone.
const card = cardFor({ step: "open", stage: "wait", phone: false, appName: "Calendar", botName: "Planner", chatBot: "Mercbot", slug: "calendar" });
const props = { card, counter: "Step 3 of 6", announcement: "Step 3 of 6. Open Calendar.", place: { left: 256, top: 100 }, phone: false };
const tagOf = (html, pattern) => html.match(pattern)?.[0] || "";

describe("the apps tour's card", () => {
  it("is a dialog named by its title and described by its words", async () => {
    const { html } = await rendered(MercbotTourCard, props);
    const dialog = attributes(tagOf(html, /<div[^>]*role="dialog"[^>]*>/u));
    const title = tagOf(html, new RegExp(`<h2[^>]*id="${dialog["aria-labelledby"]}"[^>]*>[^<]*</h2>`, "u"));
    const body = tagOf(html, new RegExp(`<p[^>]*id="${dialog["aria-describedby"]}"[^>]*>[^<]*</p>`, "u"));
    expect([textOf(title), textOf(body)]).toEqual(["Open Calendar", "Open Calendar from your Apps, or with the button below."]);
  });

  it("leaves the page around it reachable, so the control it shows can be used", async () => {
    const { html } = await rendered(MercbotTourCard, props);
    expect(attributes(tagOf(html, /<div[^>]*role="dialog"[^>]*>/u))["aria-modal"]).toBe("false");
  });

  it("takes the focus itself, without being a stop when tabbing", async () => {
    const { html } = await rendered(MercbotTourCard, props);
    expect(attributes(tagOf(html, /<div[^>]*role="dialog"[^>]*>/u)).tabindex).toBe("-1");
  });

  it("says which step it is", async () => {
    const { text } = await rendered(MercbotTourCard, props);
    expect(text).toBe("Step 3 of 6 Open Calendar Open Calendar from your Apps, or with the button below. Skip tour Skip this step Open Calendar Step 3 of 6. Open Calendar.");
  });

  it("puts Skip tour first and the main button last", async () => {
    const { html } = await rendered(MercbotTourCard, props);
    expect([...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => textOf(inside))).toEqual(["Skip tour", "Skip this step", "Open Calendar"]);
  });

  it("says each card in a polite live region", async () => {
    const { html } = await rendered(MercbotTourCard, props);
    expect(textOf(tagOf(html, /<div[^>]*aria-live="polite"[^>]*>[^<]*<\/div>/u))).toBe("Step 3 of 6. Open Calendar.");
  });

  it("stands beside its control on a computer", async () => {
    const { html } = await rendered(MercbotTourCard, props);
    expect(attributes(tagOf(html, /<div[^>]*role="dialog"[^>]*>/u)).style).toBe("left:256px;top:100px;");
  });

  it("is a bottom card on a phone", async () => {
    const { html } = await rendered(MercbotTourCard, { ...props, phone: true, place: { bottom: 16 } });
    const dialog = attributes(tagOf(html, /<div[^>]*role="dialog"[^>]*>/u));
    expect([dialog.class.split(" ").sort(), dialog.style]).toEqual([["mb-tour-card", "mb-tour-card--phone"], "bottom:16px;"]);
  });
});
