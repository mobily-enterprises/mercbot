import { nextTick, reactive, ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// Settings' own asking of a section a copy built on Mercbot adds for some people only (extensions.js settingsSections
// with `visible`): asked once, the first time Settings opens, and listed when it answers yes; asked again at the next
// opening only when its answer failed. The copy's section is a stand-in noting each ask, answering as the test sets;
// the dialog's frame draws nothing (what's tested is the dialog's own state).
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
vi.mock("vuetify/components/VDialog", () => ({ VDialog: { name: "VDialog", render: () => null } }));
vi.mock("../../src/components/mercbot/usePhone.js", () => ({ usePhone: () => ref(false) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
const { default: MercbotSettingsDialog } = await import("../../src/components/mercbot/MercbotSettingsDialog.vue");

/** Settings, opened, then closed and opened again `times` more times, each answer let in; and whether Plan is listed. */
async function openedTimes(times) {
  const page = reactive({ open: true });
  const settings = bareMountChild(MercbotSettingsDialog, () => ({ modelValue: page.open }));
  await nextTurn();
  for (let again = 0; again < times; again += 1) {
    page.open = false;
    await nextTick();
    page.open = true;
    await nextTick();
    await nextTurn();
  }
  const listed = settings.state().sections.some((entry) => entry.value === "plan");
  settings.unmount();
  return [plan.asked, listed];
}

beforeEach(() => {
  plan.asked = 0;
});

describe("Settings asking whether a copy's section is for this person", () => {
  it("asks once, the first time it opens, and lists the section that answered yes", async () => {
    plan.answer = () => Promise.resolve(true);
    expect(await openedTimes(2)).toEqual([1, true]);
  });

  it("asks once and leaves out the section that answered no", async () => {
    plan.answer = () => Promise.resolve(false);
    expect(await openedTimes(2)).toEqual([1, false]);
  });

  it("asks again at the next opening when its answer failed, and lists it once it answers yes", async () => {
    let answers = 0;
    plan.answer = () => {
      answers += 1;
      return answers === 1 ? Promise.reject(new Error("Request failed with status 503.")) : Promise.resolve(true);
    };
    expect(await openedTimes(2)).toEqual([2, true]);
  });
});
