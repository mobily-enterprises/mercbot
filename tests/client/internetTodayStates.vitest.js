import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { elements, rendered, wordsIn } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";

// Settings → Spending's Internet today (D-127): its shape, busy and named, until the day's figures come; and the day's
// line and bar under and at the home's day: at or past it, the bar is the error colour and the line says when commands
// reach the internet again, in the person's time (in Perth, an hour before the day's midnight UTC). The route is a
// stand-in: `day` is its answer, or it never answers.
const route = vi.hoisted(() => ({ day: null }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  internetApi: { today: () => (route.day ? Promise.resolve(route.day) : new Promise(() => {})) }
}));
const { default: MercbotInternetToday } = await import("../../src/components/mercbot/MercbotInternetToday.vue");

const GB = 1024 ** 3;
const MB = 1024 ** 2;
const dayOf = (received, sent) => ({ received, sent, homeDay: 20 * GB, commandIn: 2 * GB, commandOut: 200 * MB, perMinute: 120, startsAgainAt: "2026-12-20T00:00:00.000Z" });

shellPreferences.timeZone = "Australia/Perth";
shellPreferences.language = "en-AU";
beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-19T23:00:00Z"), toFake: ["Date"] }); });
afterEach(() => { route.day = null; vi.useRealTimers(); });

/** Internet today once the day's figures came: its line and its bar's colour and fill. */
async function today(received, sent) {
  route.day = dayOf(received, sent);
  const { html, drawn } = await renderedWithPresses(MercbotInternetToday, {}, { drive: (setup) => setup.load() });
  const bar = drawn.find((each) => each.name === "VProgressLinear").props;
  return [wordsIn(html, /data-testid="internet-ways"/u)[0], bar.color, bar.modelValue];
}

describe("Internet today", () => {
  it("shows its shape, busy and named, with no figures, until the day's figures come", async () => {
    const { html } = await rendered(MercbotInternetToday, {}, (setup) => { setup.load(); });
    expect([elements(html, /aria-busy="true"/u).map((busy) => busy["aria-label"]), html.includes("Used today")]).toEqual([["Loading today's internet use"], false]);
  });

  it("says when it starts again, in the person's time, under the home's day", async () => {
    expect(await today(1.5 * GB, 0.5 * GB)).toEqual(["Received 1.5 GB, sent 512.0 MB. It starts again at 8:00 am.", "primary", 10]);
  });

  it("says it's used up, the bar full and the error colour, at the home's day", async () => {
    expect(await today(19.5 * GB, 0.5 * GB)).toEqual(["Received 19.5 GB, sent 512.0 MB. Used up: commands reach the internet again at 8:00 am.", "error", 100]);
  });

  it("says it's used up, the bar no fuller than full, past the home's day", async () => {
    expect(await today(21 * GB, GB)).toEqual(["Received 21.0 GB, sent 1.0 GB. Used up: commands reach the internet again at 8:00 am.", "error", 100]);
  });
});
