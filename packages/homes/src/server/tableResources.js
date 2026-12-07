// The homes' own table as a JSKIT table resource, as its migration makes it (D-276).
import { defineTableResource } from "@jskit-ai/resource-core/shared/tableResource";

/** home_tones: a home's tone, chosen by its owners; a home with no row is Neutral */
export const homeToneResource = defineTableResource({
  name: "homeTones",
  tableName: "home_tones",
  ownership: "workspace",
  schema: {
    tone: { type: "string", maxLength: 16, noTrim: true, required: true },
    updatedAt: { type: "dateTime" },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});
