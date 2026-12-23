import { nextTick, reactive, ref, shallowRef } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";
import { bareMountChild } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// The Settings card's own asking (amazing mode, MercbotSettingsCards.vue; settingsCards.js askAddedSections) of a section
// a copy built on Mercbot adds for some people only (extensions.js settingsSections with `visible`): asked once, the
// first time Settings opens, and drawn as a tile when it answers yes; asked again at the next opening only when its
// answer failed, as Classic's Settings does (settingsDialogVisibleAsk.vitest.js). The copy's section is a stand-in
// noting each ask, answering as the test sets; the card draws nothing here (what's tested is its own tiles).
const plan = vi.hoisted(() => ({ answer: () => Promise.resolve(true), asked: 0 }));
vi.mock("../../src/components/mercbot/extensions.js", async (importOriginal) => {
  const { default: own } = await importOriginal();
  return {
    default: {
      ...own,
      settingsSections: [{
        value: "plan",
        title: "Plan",
        icon: "$star",
        visible: () => {
          plan.asked += 1;
          return plan.answer();
        }
      }]
    }
  };
});
vi.mock("vue-router", () => ({ RouterLink: {}, useRoute: () => ({ query: {} }), useRouter: () => ({ push: async () => {} }) }));
vi.mock("../../src/components/mercbot/usePhone.js", () => ({ usePhone: () => ref(false) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const { default: MercbotSettingsCards } = await import("../../src/components/mercbot/MercbotSettingsCards.vue");

/** The Settings card, opened, then closed and opened again `times` more times, each answer let in; and whether Plan is a tile. */
async function openedTimes(times) {
  const page = reactive({ open: true });
  const settings = bareMountChild(MercbotSettingsCards, () => ({ modelValue: page.open }), { [CHAT_CARD_HOST_KEY]: { element: shallowRef("#cards") } });
  await nextTurn();
  for (let again = 0; again < times; again += 1) {
    page.open = false;
    await nextTick();
    page.open = true;
    await nextTick();
    await nextTurn();
  }
  const tiled = settings.state().tiles.some((tile) => tile.title === "Plan");
  settings.unmount();
  return [plan.asked, tiled];
}

beforeEach(() => {
  plan.asked = 0;
});

describe("the Settings card asking whether a copy's section is for this person", () => {
  it("asks once, the first time it opens, and draws the section that answered yes as a tile", async () => {
    plan.answer = () => Promise.resolve(true);
    expect(await openedTimes(2)).toEqual([1, true]);
  });

  it("asks once and draws no tile for the section that answered no", async () => {
    plan.answer = () => Promise.resolve(false);
    expect(await openedTimes(2)).toEqual([1, false]);
  });

  it("asks again at the next opening when its answer failed, and draws its tile once it answers yes", async () => {
    let answers = 0;
    plan.answer = () => {
      answers += 1;
      return answers === 1 ? Promise.reject(new Error("Request failed with status 503.")) : Promise.resolve(true);
    };
    expect(await openedTimes(2)).toEqual([2, true]);
  });
});
