import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import MercbotVaultPhoto from "../../src/components/mercbot/MercbotVaultPhoto.vue";

// The Vault's photo reader says who reads the photo: the copy's images AI, whichever provider runs it (D-72), never a
// provider by name.
describe("the Vault's photo reader", () => {
  it("says the pictures AI reads the photo, and Mercbot doesn't keep it", async () => {
    const app = createSSRApp(MercbotVaultPhoto);
    app.use(createVuetify(createMaterialVuetifyOptions({ theme })));
    const html = await renderToString(app);
    const note = /<p class="mb-photo__note"[^>]*>([^<]*)<\/p>/u.exec(html)?.[1];
    expect(note).toBe("A photo of a business card, a letter or another document. The pictures AI reads it; Mercbot doesn&#39;t keep the photo.");
  });
});
