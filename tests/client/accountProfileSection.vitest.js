import { createSSRApp, h, reactive, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";

// Account settings → Profile: the avatar's picture has words for a screen reader, the person's name with "avatar" (or
// "Your avatar" before a name), since no name sits beside it. The settings runtime is a stand-in holding a picture.
const { default: AccountSettingsProfileSection } = await import("../../src/components/account/settings/AccountSettingsProfileSection.vue");

/** The words each picture of a profile named `displayName` is given (v-img's `alt`, which its <img> carries). */
async function pictureWords(displayName) {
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
  await renderToString(app);
  return words;
}

describe("the profile's avatar", () => {
  it("names its picture: the person's avatar, or Your avatar before a name is given", async () => {
    expect([await pictureWords("Mia Rossi"), await pictureWords("")]).toEqual([["Mia Rossi's avatar"], ["Your avatar"]]);
  });
});
