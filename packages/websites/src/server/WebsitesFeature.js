import { resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { defineFeature } from "@jskit-ai/kernel/server/features";
import { passedOn } from "@jskit-ai/resource-runtime/server";
import { homeWebsiteResource, pagePublicationResource } from "./tableResources.js";
import { registerWebsiteRoutes } from "./websiteRoutes.js";
import { createWebsites, websiteColumn, websiteFoldersOn } from "./websites.js";
import { SEALED_COLUMN_SEARCH } from "@local/account/vault-crypto";

/** The search entry page_publications' owns entry adds: the publications of any of some pages, by their paths. */
const PUBLICATION_FILTERS = Object.freeze({
  pathIn: { type: "array", actualField: "path", filterOperator: "in" }
});

/** The search entry home_websites' owns entry adds: a website no publish or change holds (its lease none, or ended). */
const WEBSITE_FILTERS = Object.freeze({
  // The websites after an id, which the account's re-seal upkeep walks forward by (websiteColumn).
  ...SEALED_COLUMN_SEARCH,
  publishingFree: {
    type: "boolean",
    applyFilter(query, free, { column }) {
      if (free) query.where((either) => either.whereNull(column("publishingUntil")).orWhereRaw("?? <= now()", [column("publishingUntil")]));
    }
  }
});

/** The tables the websites feature owns. */
export const WEBSITES_OWNS = Object.freeze([
  { resource: homeWebsiteResource, searchSchema: WEBSITE_FILTERS },
  { resource: pagePublicationResource, searchSchema: PUBLICATION_FILTERS }
]);

// A home's own website (D-84): a folder a web server already serves (unless MERCBOT_WEBSITE_FOLDERS=off), or
// S3-compatible storage, and the address it is served at; the pages people publish there follow their files as they
// move or go. The whole feature is this package, so a server composed without it has no website, its routes or its
// tables. A copy built on Mercbot may refuse a home's publishing (`mercbot.publish-check`, D-267).
const WebsitesFeature = defineFeature({
  id: "mercbot.websites",
  domain: "websites",
  owns: WEBSITES_OWNS,
  systemScope:
    "follow a page published to its home's website as it moves or goes in the home's files, which runs after the files' own route allowed it: its publication moves with it, or its copy is taken off the website",
  requires: {
    records: "mercbot.bots.records",
    account: "mercbot.account",
    http: "runtime.http",
    env: "runtime.env",
    files: "mercbot.files"
  },
  optional: {
    // A copy's check of what a home publishes beyond itself (D-267): a page published to its website.
    publishCheck: "mercbot.publish-check"
  },
  /**
   * @param {object} capabilities
   * @param {{ directory: object }} capabilities.records mercbot.bots.records
   * @param {import("@local/account/server/types").Account} capabilities.account mercbot.account: who runs this copy
   * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} capabilities.http
   * @param {import("@jskit-ai/kernel/server/types").RuntimeEnv} capabilities.env
   * @param {import("@local/files/server/types").Files} capabilities.files mercbot.files: its pages
   * @param {import("@local/account/publish-check").PublishCheck | null} capabilities.publishCheck a copy's check of what a
   *   home publishes beyond itself (D-267); none in Mercbot itself
   * @param {Record<string, any>} capabilities.resources this feature's handles
   * @param {(reason: string) => object} capabilities.systemContext
   */
  setup({ records, account, http, env, files, publishCheck = null, resources, systemContext }) {
    const runsThisCopy = (options) => account.runsThisCopy(resolveAuditActorId(options?.context), passedOn(options));
    // A website's place is sealed for its home's row (the account's sealed values, which keep it sealed as the keeper seals).
    account.sealed?.addColumn(websiteColumn(resources, systemContext));
    const websites = createWebsites({
      resources, systemContext, env, pages: files.pages, runsThisCopy, publishCheck, sealed: account.sealed
    });
    files.pages.follow(websites.pageChanged);
    // A folder on this computer is offered only to whoever runs the copy, and only where the copy keeps websites in folders.
    const mayUseFolder = async (options) => websiteFoldersOn(env) && runsThisCopy(options);
    registerWebsiteRoutes(http, { websites, pages: files.pages, directory: records.directory, mayUseFolder });
    return {};
  }
});

export { WebsitesFeature };
