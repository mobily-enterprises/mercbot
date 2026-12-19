import { afterEach, describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";

// Settings → Spending's Internet today says what it is before its figures (UX pass: "0 B of 20.0 GB" read as nothing a
// person knew): what the bots' commands on their computers took from the internet and sent today, of the home's day.
// The day starts again at midnight UTC, said as the time it is where the person is: in Perth, 8 am.
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  internetApi: {
    today: async () => ({
      received: 0, sent: 0, homeDay: 20 * 1024 ** 3, commandIn: 2 * 1024 ** 3, commandOut: 200 * 1024 ** 2, perMinute: 120,
      startsAgainAt: "2026-12-20T00:00:00.000Z"
    })
  }
}));
const { default: MercbotInternetToday } = await import("../../src/components/mercbot/MercbotInternetToday.vue");

const inPerth = () => Object.assign(shellPreferences, { timeZone: "Australia/Perth", language: "en-AU" });
inPerth();
afterEach(() => {
  vi.useRealTimers();
  inPerth();
});

/** Internet today read at `now`. */
async function readAt(now) {
  vi.useFakeTimers({ now: new Date(now), toFake: ["Date"] });
  return rendered(MercbotInternetToday, {}, (setup) => setup.load());
}

describe("Internet today", () => {
  it("says what it counts before its figures", async () => {
    const { text } = await readAt("2026-12-19T22:00:00Z");
    expect(text).toBe([
      "Internet today",
      "What your bots' commands on their computers downloaded and uploaded today, of the most this home's may in a day.",
      "Used today 0 B of 20.0 GB",
      "Received 0 B, sent 0 B. It starts again at 8:00 am.",
      "Each command may receive 2.0 GB and send 200.0 MB, and each bot may open 120 new connections a minute. A bot whose command goes past one is told why in its output."
    ].join(" "));
  });

  it("says it starts again tomorrow when the person's day ends first", async () => {
    const { html } = await readAt("2026-12-19T03:00:00Z");
    expect(wordsIn(html, /data-testid="internet-ways"/u)).toEqual(["Received 0 B, sent 0 B. It starts again tomorrow at 8:00 am."]);
  });

  // In London in winter the day's midnight UTC is midnight there: said as midnight, never "tomorrow at 0:00".
  it("says it starts again at midnight where the day's restart is the person's midnight", async () => {
    Object.assign(shellPreferences, { timeZone: "Europe/London", language: "en-GB" });
    const { html } = await readAt("2026-12-19T15:00:00Z");
    expect(wordsIn(html, /data-testid="internet-ways"/u)).toEqual(["Received 0 B, sent 0 B. It starts again at midnight."]);
  });
});
