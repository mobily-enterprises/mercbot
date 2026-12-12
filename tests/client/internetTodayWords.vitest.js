import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Settings → Spending's Internet today says what it is before its figures (UX pass: "0 B of 20.0 GB" read as nothing a
// person knew): what the bots' commands on their computers took from the internet and sent today, of the home's day.
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  internetApi: { today: async () => ({ received: 0, sent: 0, homeDay: 20 * 1024 ** 3, commandIn: 2 * 1024 ** 3, commandOut: 200 * 1024 ** 2, perMinute: 120 }) }
}));
const { default: MercbotInternetToday } = await import("../../src/components/mercbot/MercbotInternetToday.vue");

describe("Internet today", () => {
  it("says what it counts before its figures", async () => {
    const { text } = await rendered(MercbotInternetToday, {}, (setup) => setup.load());
    expect(text).toBe([
      "Internet today",
      "What your bots' commands on their computers downloaded and uploaded today, of the most this home's may in a day.",
      "Used today 0 B of 20.0 GB",
      "Received 0 B, sent 0 B. It starts again at midnight UTC.",
      "Each command may receive 2.0 GB and send 200.0 MB, and each bot may open 120 new connections a minute. A bot whose command goes past one is told why in its output."
    ].join(" "));
  });
});
