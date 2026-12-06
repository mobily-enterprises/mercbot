import { nextTick, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";

// A settings dropdown (Theme, Language, Main bot…) chosen with the keyboard alone: the arrows move through the options,
// Home and End go to the first and last, Enter chooses, Escape closes without choosing; focus goes back to the
// dropdown's button either way. The menu renders its content in place, as it does once it's open in a browser.
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VMenu: defineComponent({
      name: "VMenu",
      setup: (_props, { slots }) => () => render("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()])
    })
  };
});
const { default: MercbotSettingsSelect } = await import("../../src/components/mercbot/MercbotSettingsSelect.vue");

const OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" }
];

/** The dropdown at `value`, its menu open, its button a stand-in that notes each time it's focused. */
async function opened({ value = "light", searchable = false } = {}) {
  const chosen = ref(value);
  const page = bareMount(MercbotSettingsSelect, {
    options: OPTIONS,
    label: "Theme",
    searchable,
    modelValue: chosen.value,
    "onUpdate:modelValue": (next) => (chosen.value = next)
  });
  const button = { focused: 0, focus() { this.focused += 1; } };
  page.setup.button = button;
  page.setup.open = true;
  await nextTick();
  return { page, chosen, button };
}

/** Presses `key` where the keyboard is, noting whether the page kept it from the browser. */
function press(page, key) {
  const event = { key, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
  page.setup.onKeydown(event);
  return event;
}

describe("a settings dropdown by keyboard", () => {
  it("opens at the option chosen now", async () => {
    const { page } = await opened({ value: "dark" });
    expect(page.setup.active).toBe(2);
    page.unmount();
  });

  it("moves with the arrows, Home and End, never past the ends", async () => {
    const { page } = await opened({ value: "system" });
    const moves = ["ArrowUp", "ArrowDown", "ArrowDown", "ArrowDown", "Home", "End"].map((key) => {
      expect(press(page, key).prevented).toBe(true);
      return page.setup.active;
    });
    expect(moves).toEqual([0, 1, 2, 2, 0, 2]);
    page.unmount();
  });

  it("chooses the option it's at with Enter, closes, and puts focus back on the dropdown", async () => {
    const { page, chosen, button } = await opened({ value: "light" });
    press(page, "ArrowDown");
    press(page, "Enter");
    expect([chosen.value, page.setup.open, button.focused]).toEqual(["dark", false, 1]);
    page.unmount();
  });

  it("chooses with Space too, where there's no search field to type it in", async () => {
    const { page, chosen } = await opened({ value: "light" });
    press(page, "ArrowUp");
    press(page, " ");
    expect(chosen.value).toBe("system");
    page.unmount();
  });

  it("closes with Escape without choosing, and puts focus back on the dropdown, leaving Settings open", async () => {
    const { page, chosen, button } = await opened({ value: "light" });
    press(page, "ArrowDown");
    const escape = press(page, "Escape");
    expect([chosen.value, page.setup.open, button.focused, escape.stopped]).toEqual(["light", false, 1, true]);
    page.unmount();
  });

  it("in a searchable list, starts at the first match as the person types, and leaves Space and Home to the field", async () => {
    const { page, chosen } = await opened({ value: "dark", searchable: true });
    page.setup.query = "t";
    page.setup.searched();
    expect([page.setup.shown.map((option) => option.value), page.setup.active]).toEqual([["system", "light"], 0]);
    expect([press(page, " ").prevented, press(page, "Home").prevented]).toEqual([false, false]);
    press(page, "ArrowDown");
    press(page, "Enter");
    expect(chosen.value).toBe("light");
    page.unmount();
  });

  it("leaves Enter and Space on the search's Clear button to the button, choosing nothing", async () => {
    const { page, chosen } = await opened({ value: "light", searchable: true });
    page.setup.query = "dar";
    page.setup.searched();
    // The key comes up from Clear, a button inside the search field, to the field's own keydown.
    const clear = { tagName: "BUTTON" };
    const pressed = ["Enter", " "].map((key) => {
      const event = { key, target: clear, prevented: false, preventDefault() { this.prevented = true; }, stopPropagation() {} };
      page.setup.onKeydown(event);
      return event.prevented;
    });
    expect([chosen.value, page.setup.open, pressed]).toEqual(["light", true, [false, false]]);
    page.unmount();
  });

  it("names its list and options for a screen reader, the one it's at as the list's active option", async () => {
    const { html } = await rendered(MercbotSettingsSelect, { options: OPTIONS, label: "Theme", modelValue: "light" }, (select) => {
      select.open = true;
    });
    const list = /<ul[^>]*role="listbox"[^>]*>/u.exec(html)?.[0] || "";
    expect(list).toContain('tabindex="0"');
    expect(list).toContain('aria-label="Theme"');
    const active = /aria-activedescendant="([^"]+)"/u.exec(list)?.[1];
    const options = [...html.matchAll(/<li[^>]*id="([^"]+)"[^>]*role="option"[^>]*aria-selected="(true|false)"/gu)].map(([, id, selected]) => [id, selected]);
    expect(options.map(([, selected]) => selected)).toEqual(["false", "true", "false"]);
    expect(active).toBe(options[1][0]);
  });

  it("tells a screen reader the value chosen, beside the dropdown's name", async () => {
    const { html } = await rendered(MercbotSettingsSelect, { options: OPTIONS, label: "Theme", modelValue: "dark" });
    const button = /<button[^>]*class="mb-select"[^>]*>/u.exec(html)?.[0] || "";
    const described = / aria-describedby="([^"]+)"/u.exec(button)?.[1];
    expect(/ aria-label="([^"]*)"/u.exec(button)?.[1]).toBe("Theme");
    expect(new RegExp(`<span[^>]* id="${described}"[^>]*>([^<]*)</span>`, "u").exec(html)?.[1]).toBe("Dark");
  });
});

// A searchable dropdown (Language, Timezone) whose search matches nothing says so, naming what was typed, rather than
// showing an empty list; the search field's clear button empties it.
describe("a searchable settings dropdown whose search matches nothing", () => {
  it("says nothing matches what was typed, and nothing while something does", async () => {
    const { page } = await opened({ searchable: true });
    page.setup.query = "Klingon";
    await nextTick();
    expect([page.setup.shown.length, page.setup.noMatch]).toEqual([0, "Nothing matches “Klingon”."]);
    page.setup.query = "dar";
    await nextTick();
    expect(page.setup.noMatch).toBe("");
    page.unmount();
  });
});
