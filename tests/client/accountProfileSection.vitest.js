import { createSSRApp, h, reactive, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import AccountSettingsProfileSection from "../../src/components/account/settings/AccountSettingsProfileSection.vue";

// Account settings → Profile: the avatar's picture has words for a screen reader, the person's name with "avatar" (or
// "Your avatar" before a name), since no name sits beside it. The settings runtime is a stand-in holding a picture.

/** The profile section rendered for a profile named `displayName`, and the words each of its pictures is given. */
async function rendered(displayName) {
  const profile = {
    avatar: reactive({ size: 64, effectiveUrl: "https://www.gravatar.com/avatar/abc?s=64", hasUploadedAvatar: false }),
    initials: ref("MB"),
    form: reactive({ displayName, email: "mia@example.com" }),
    fieldErrors: reactive({}),
    isSaving: ref(false),
    isDeletingAvatar: ref(false),
    isRefreshing: ref(false),
    selectedAvatarFileName: ref(""),
    submit: () => {},
    openAvatarEditor: () => {},
    removeAvatar: () => {}
  };
  const app = createSSRApp({ render: () => h(AccountSettingsProfileSection, { runtime: { profile } }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  // The server's render draws no <img> (v-img loads its picture once mounted), so the words are read off each v-img.
  const words = [];
  app.mixin({ created() { if (this.$options.name === "VImg") words.push(this.$props.alt ?? null); } });
  const html = (await renderToString(app)).replaceAll("&#39;", "'");
  return { html, words };
}

describe("the profile's avatar", () => {
  it("names its picture: the person's avatar, or Your avatar before a name is given", async () => {
    expect([(await rendered("Mia Rossi")).words, (await rendered("")).words]).toEqual([["Mia Rossi's avatar"], ["Your avatar"]]);
  });
});

describe("the profile's email", () => {
  // A person's own copy has no sign-in (D-81), so no sign-in account manages the address; it just can't be changed here
  // (UX pass).
  it("says it can't be changed here, never that a sign-in account manages it", async () => {
    const { html } = await rendered("Mia Rossi");
    expect([html.includes("Can't be changed here"), html.includes("sign-in")]).toEqual([true, false]);
  });
});

// Your account draws each section's form flat on the page (theme/index.js withAccountLook), so Profile has no card of
// its own, and shows the picture beside its buttons with no developer's size line under it.
describe("the profile's form", () => {
  it("sits flat on the page, with no card and no preview size", async () => {
    const { html } = await rendered("Mia Rossi");
    expect([html.includes("v-sheet"), html.includes("Preview size")]).toEqual([false, false]);
  });
});

