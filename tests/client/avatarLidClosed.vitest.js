import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";

// Mercbot's eyes may close only while he sleeps, in amazing mode (D-331, amending D-44): a face given `lid: "closed"`
// draws its lids down over the eyes and the closed eyes' curves; a face given no lid has none, so its eyes never close.
vi.mock("vuetify", () => ({ useTheme: () => ({ current: { value: { dark: false, colors: {} } } }) }));

const { default: MercbotAvatar } = await import("../../src/components/mercbot/MercbotAvatar.vue");
const { builderBotId } = await import("../../src/components/mercbot/builderBot.js");
const MERCBOT = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };

async function drawn(props) {
  return renderToString(createSSRApp({ render: () => h(MercbotAvatar, { bot: MERCBOT, size: 120, ...props }) }));
}

describe("a face's closed eyes", () => {
  it("draws the lids down and the closed eyes' curves when its lid is closed", async () => {
    const html = await drawn({ lid: "closed" });
    expect([html.includes("mb-face__lid--closed"), (html.match(/class="mb-face__shut-eye"/gu) || []).length]).toEqual([true, 2]);
  });

  // The browser check (22 Dec): the whites' anti-aliased edges showed as thin rings around the shut lids, as the lids are
  // clipped to the whites. Closed, each white is covered in the cloud's own colour, a little past its edge.
  it("covers each eye's white, edge and all, in the cloud's colour when its lid is closed", async () => {
    const html = await drawn({ lid: "closed" });
    const covers = html.match(/<ellipse[^>]*class="mb-face__shut-cover"[^>]*>/gu) || [];
    expect(covers.map((cover) => [cover.includes('fill="#FD690F"'), cover.includes('stroke="#FD690F"')])).toEqual([[true, true], [true, true]]);
  });

  // The Builder's pondering face keeps a raised brow; asleep, his face is calm: both brows level, none raised.
  it("rests both brows level on the Builder's face while its lid is closed", async () => {
    builderBotId.value = "1";
    try {
      const html = await drawn({ lid: "closed" });
      expect([html.includes("M54 25 Q64 18 74 23"), (html.match(/class="mb-face__brow-level"/gu) || []).length]).toEqual([false, 2]);
    } finally {
      builderBotId.value = null;
    }
  });

  it("never closes a face given no lid", async () => {
    const html = await drawn({});
    expect([html.includes("mb-face__lid"), html.includes("mb-face__shut")]).toEqual([false, false]);
  });

  it("keeps a half-blink's eyes open", async () => {
    const html = await drawn({ lid: "half" });
    expect([html.includes("mb-face__lid--half"), html.includes("mb-face__shut")]).toEqual([true, false]);
  });
});
