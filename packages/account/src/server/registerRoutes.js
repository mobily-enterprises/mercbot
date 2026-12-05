import { checkRouteVisibility } from "@jskit-ai/kernel/shared/support/visibility";
import { AccountError } from "./accountError.js";
import { mediaRefusal } from "./mediaCheck.js";
import { readerOf } from "./spending.js";
import { PHOTO_LIMIT } from "./vaultPhoto.js";
import { mustManageVault, vaultItemMissing } from "./accountService.js";

// The account menu's routes. A route's answer is the service's result, or the refusal it raised
// with its status code, message and code; any other failure is the server's own (a hidden 500).
// Routes for things a home owns (D-36) live under /api/w/:workspaceSlug/…; JSKIT checks the
// person belongs to that home and fills request.workspace before the handler runs.

const IN_HOME = Object.freeze({ auth: "required", contextPolicy: "required", visibility: checkRouteVisibility("workspace_user") });
// Reading a photo is a paid call to the images AI: ten a minute from one address, as signing in takes. Each server
// counts its own (D-15).
const IN_HOME_PAID = Object.freeze({ ...IN_HOME, rateLimit: { max: 10, timeWindow: "1 minute" } });

/** Sends an account refusal with its status, message and code; any other error is thrown on. */
function refuse(reply, error) {
  if (!(error instanceof AccountError)) throw error;
  reply.code(error.statusCode).send({ error: error.message, code: error.code, params: error.params });
}

/**
 * A route handler that sends what `work` answers for the request.
 * @param {(request: import("fastify").FastifyRequest) => Promise<unknown>} work
 */
function answering(work) {
  return async function answer(request, reply) {
    try {
      reply.send(await work(request));
    } catch (error) {
      refuse(reply, error);
    }
  };
}

/**
 * @param {import("@jskit-ai/kernel/server/types").RuntimeHttp} http
 * @param {object} capabilities
 * @param {import("./types.js").Account} capabilities.account
 * @param {import("./types.js").Spending} capabilities.spending what a home has spent
 * @param {import("@jskit-ai/uploads-runtime/server/types").RuntimeUploads} capabilities.uploads
 * @param {ReturnType<typeof import("./meter.js").createMeter>["track"]} capabilities.track the meter's, for the AI work a route does for the person
 * @param {ReturnType<typeof import("./mediaCheck.js").createMediaGuard>} capabilities.media how a copy checks pictures (D-90)
 */
export function registerRoutes(http, { account, spending, uploads, track, media }) {
  const homeId = (request) => String(request.workspace.id);

  async function usage(request) {
    return spending.summary(homeId(request), readerOf(request));
  }

  async function report(request) {
    return spending.report(homeId(request), readerOf(request));
  }

  /** The report's range as a CSV download, streamed. */
  async function exportReport(request, reply) {
    try {
      const { fileName, stream } = await spending.exportCsv(homeId(request), readerOf(request));
      reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${fileName}"`).send(stream);
    } catch (error) {
      refuse(reply, error);
    }
  }

  // A page of the Vault: ?kind= (login, card, secret or contact; every kind without it), ?q= (words in an item's label or plain
  // fields) and ?after= (the page before's next). With ?ids=12,15,40 (at most 50), those items alone, as `{ items }`:
  // a chat's Vault cards, read together (D-263).
  async function vault(request) {
    const { kind, q, after, ids } = request.query || {};
    if (ids !== undefined) return account.vaultItemsById(ids, await request.callOptions());
    return account.vault({ kind, q, after }, await request.callOptions());
  }

  async function addVaultItem(request) {
    return account.addVaultItem(request.body || {}, await request.callOptions());
  }

  // One item, as a chat's Vault card shows it (D-263); 404 once it's gone.
  async function vaultItem(request) {
    const item = await account.vaultItem(request.params.itemId, await request.callOptions());
    if (!item) throw vaultItemMissing();
    return { item };
  }

  async function updateVaultItem(request) {
    return account.updateVaultItem(request.params.itemId, request.body || {}, await request.callOptions());
  }

  // An item's hidden values, for anyone in the home (Show, D-263). A POST, so nothing prefetches it, and never kept by
  // a cache on the way.
  async function revealVaultItem(request, reply) {
    try {
      const answer = await account.revealVaultItem(request.params.itemId, await request.callOptions());
      reply.header("cache-control", "no-store").send(answer);
    } catch (error) {
      refuse(reply, error);
    }
  }

  async function importVaultItems(request) {
    return account.importVaultItems(request.body || {}, await request.callOptions());
  }

  // A photo to read contact details from (multipart, field "photo"): a JPEG, PNG or WebP picture. It's read for the
  // person, so a failure of the images AI is kept with the AI providers' other failures (meter.js), and what the call
  // used is recorded for the home it's read in (D-73), which may refuse it (meter.js refuseWork).
  async function readVaultPhoto(request) {
    // Reading a photo fills in a new item, which only the home's owners and admins add (D-263): refused before the
    // photo is read, checked or sent on.
    mustManageVault(request);
    const part = await uploads.readSingleMultipartFile(request, { fieldName: "photo", label: "Photo", maxBytes: PHOTO_LIMIT, required: true });
    const data = await uploads.readUploadBuffer(part.stream, { fieldName: "photo", label: "Photo", maxBytes: PHOTO_LIMIT });
    const type = uploads.detectCommonMimeTypeFromBuffer(data);
    if (!type.startsWith("image/")) {
      throw new AccountError(400, "Send the photo as a JPEG, PNG or WebP picture.", { code: "account_vault_photo_type" });
    }
    // A copy that checks pictures (D-90) checks the photo before the images AI sees it: one it blocks, or can't check now,
    // goes nowhere.
    const refusal = mediaRefusal(await media.check({
      bytes: data, origin: "vault_photo", workspaceId: homeId(request), userId: request.user.id, path: null, ip: request.ip ?? null
    }));
    if (refusal) throw new AccountError(refusal.status, refusal.message, { code: refusal.code });
    return track({ userId: request.user.id, workspaceId: homeId(request) }, () => account.readVaultPhoto({ data, type }));
  }

  async function deleteVaultItem(request) {
    return account.deleteVaultItem(request.params.itemId, await request.callOptions());
  }

  http.router.register("GET", "/api/w/:workspaceSlug/usage", IN_HOME, answering(usage));
  http.router.register("GET", "/api/w/:workspaceSlug/spending", IN_HOME, answering(report));
  http.router.register("GET", "/api/w/:workspaceSlug/spending/export", IN_HOME, exportReport);
  // The Vault is the home's (D8), so its routes are the home's.
  http.router.register("GET", "/api/w/:workspaceSlug/vault", IN_HOME, answering(vault));
  http.router.register("POST", "/api/w/:workspaceSlug/vault", IN_HOME, answering(addVaultItem));
  http.router.register("POST", "/api/w/:workspaceSlug/vault/import", IN_HOME, answering(importVaultItems));
  http.router.register("POST", "/api/w/:workspaceSlug/vault/read-photo", IN_HOME_PAID, answering(readVaultPhoto));
  http.router.register("GET", "/api/w/:workspaceSlug/vault/:itemId", IN_HOME, answering(vaultItem));
  http.router.register("PATCH", "/api/w/:workspaceSlug/vault/:itemId", IN_HOME, answering(updateVaultItem));
  http.router.register("POST", "/api/w/:workspaceSlug/vault/:itemId/reveal", IN_HOME, revealVaultItem);
  http.router.register("DELETE", "/api/w/:workspaceSlug/vault/:itemId", IN_HOME, answering(deleteVaultItem));
}
