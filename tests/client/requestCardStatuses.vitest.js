import { describe, expect, it, vi } from "vitest";
import { buttonNamed, rendered, wordsIn } from "./ssrRendered.js";

// A request between bots in the chat that asked (MercbotRequestCard.vue, D-46): whom it went to, how it stands in words,
// what the person can do or should know now (a question, whose OK it waits for), and Cancel only while it's open and
// the OK it waits for isn't someone else's.
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
const { default: MercbotRequestCard } = await import("../../src/components/mercbot/MercbotRequestCard.vue");

/** The card for a request in `status`, as the chat shows it: [title, status, hint, Cancel offered]. */
async function card(status, { kind = "ask", waitingFor = "", question = "" } = {}) {
  const message = { id: "m1", body: { requestId: "3", kind, status, brief: "Find a recipe.", question, other: { id: "2", name: "Chef", shape: "cloud", color: "#FD690F" } } };
  const { html } = await rendered(MercbotRequestCard, { message, waitingFor });
  return [
    wordsIn(html, /class="mb-request__title"/u)[0],
    wordsIn(html, /class="[^"]*\bmb-request__status--/u)[0],
    wordsIn(html, /class="mb-request__hint"/u)[0] ?? "",
    Boolean(buttonNamed(html, "Cancel"))
  ];
}

describe("a request card", () => {
  it("names the bot asked, or the bot it was passed to", async () => {
    expect([(await card("working"))[0], (await card("working", { kind: "pass" }))[0]]).toEqual(["Asked Chef", "Passed to Chef"]);
  });

  it("says how the request stands, in words, for each status", async () => {
    const statuses = ["queued", "working", "question", "done", "failed", "cancelled"];
    const said = [];
    for (const status of statuses) said.push((await card(status))[1]);
    expect(said).toEqual(["Starting", "Working", "Has a question", "Done", "Couldn't finish", "Cancelled"]);
  });

  it("shows the question the bot asked", async () => {
    expect(await card("question", { question: "Vegetarian?" })).toEqual(["Asked Chef", "Has a question", "Chef asks: Vegetarian?", true]);
  });

  it("waiting for the person's own OK, says it's below, with Cancel", async () => {
    expect(await card("waiting_approval")).toEqual(["Asked Chef", "Waiting for your OK", "Waiting for your OK below", true]);
  });

  it("waiting for someone else's OK, names them, with no Cancel", async () => {
    expect(await card("waiting_approval", { waitingFor: "Ben" })).toEqual(["Asked Chef", "Waiting for an OK", "Waiting for Ben's OK", false]);
  });

  it("offers Cancel only while the request is open", async () => {
    const offered = {};
    for (const status of ["queued", "working", "question", "done", "failed", "cancelled"]) offered[status] = (await card(status))[3];
    expect(offered).toEqual({ queued: true, working: true, question: true, done: false, failed: false, cancelled: false });
  });
});
