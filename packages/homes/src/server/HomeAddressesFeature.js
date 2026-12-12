import { defineFeature } from "@jskit-ai/kernel/server/features";
import { registerHomeAddressRoutes } from "./homeAddressRoutes.js";

// Whether a home's address is free (D-295), asked before a home is made, so the first-home screen and New home say it's
// taken in place. Its own feature, apart from HomesFeature, which JSKIT's workspaces take their first home's name from:
// this one reads the workspaces' records. Until JSKIT refuses a taken requested slug itself (reported to jskit-ai,
// 2026-12-12).
const HomeAddressesFeature = defineFeature({
  id: "mercbot.homes.addresses",
  domain: "homes",
  requires: {
    http: "runtime.http",
    workspaceRecords: "workspaces"
  },
  /**
   * @param {object} capabilities
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {{ listSlugsIn: (slugs: string[], options?: object) => Promise<Set<string>> }} capabilities.workspaceRecords
   */
  setup({ http, workspaceRecords }) {
    registerHomeAddressRoutes(http, { workspaceRecords });
    return {};
  }
});

export { HomeAddressesFeature };
