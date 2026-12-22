// The tables as JSKIT table resources, one per table, as the migrations make them. Row policies, search entries
// and hooks go in the owner feature's `owns` entries.
import { defineTableResource } from "@jskit-ai/resource-core/shared/tableResource";

/** chat_computers
 * a chat's computer (conversation_id, D-197): the chat's, used by whoever can open it and run by its leader
 */
export const chatComputerResource = defineTableResource({
  name: "chatComputers",
  tableName: "chat_computers",
  ownership: "workspace",
  idProperty: "conversation_id",
  schema: {
    id: { type: "id", primary: true, required: true, storage: { column: "conversation_id" } },
    // The person who took over the computer and since when (D16): no bot acts on it until it's handed back.
    controlledAt: { type: "dateTime", nullable: true },
    controlledBy: { type: "id", nullable: true },
    error: { type: "string", noTrim: true },
    // The person who turned it off from the app and when: nothing wakes it by itself until it starts again.
    offAt: { type: "dateTime", nullable: true },
    offBy: { type: "id", nullable: true },
    serverId: { type: "string", maxLength: 200, noTrim: true, required: true },
    state: { type: "string", maxLength: 20, noTrim: true, search: true },
    updatedAt: { type: "dateTime" },
    url: { type: "string", noTrim: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** chat_browser_state
 * the saved browser of a chat's own computer (conversation_id)
 */
export const chatBrowserStateResource = defineTableResource({
  name: "chatBrowserState",
  tableName: "chat_browser_state",
  ownership: "workspace",
  idProperty: "conversation_id",
  schema: {
    id: { type: "id", primary: true, required: true, storage: { column: "conversation_id" } },
    cookiesSavedAt: { type: "dateTime", nullable: true },
    cookiesSha256: { type: "string", maxLength: 64, noTrim: true, nullable: true },
    profileBytes: { type: "integer", nullable: true },
    profileFile: { type: "string", maxLength: 80, noTrim: true, nullable: true },
    profileSavedAt: { type: "dateTime", nullable: true },
    profileSha256: { type: "string", maxLength: 64, noTrim: true, nullable: true },
    // What's signed in on its browser, as the computer panel shows it (D16): [{ label, kind, since }].
    signIns: { type: "array" },
    url: { type: "string", noTrim: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** chat_computer_tickets
 * a screen ticket for a chat's own computer (conversation_id)
 * a ticket redeemed without a home (desktop socket) is read in the computer's system scope
 */
export const chatComputerTicketResource = defineTableResource({
  name: "chatComputerTickets",
  tableName: "chat_computer_tickets",
  ownership: "workspace",
  idProperty: "ticket",
  schema: {
    id: { type: "string", primary: true, maxLength: 64, noTrim: true, required: true, storage: { column: "ticket" } },
    conversationId: { type: "id", required: true, search: true },
    expiresAt: { type: "dateTime", required: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});

/** mercbot_servers
 * deployment-wide
 */
export const mercbotServerResource = defineTableResource({
  name: "mercbotServers",
  tableName: "mercbot_servers",
  ownership: "public",
  schema: {
    id: { type: "string", primary: true, maxLength: 200, noTrim: true, required: true },
    seenAt: { type: "dateTime" },
    url: { type: "string", maxLength: 500, noTrim: true, required: true }
  }
});

/** mercbot_settings
 * deployment-wide
 */
export const mercbotSettingResource = defineTableResource({
  name: "mercbotSettings",
  tableName: "mercbot_settings",
  ownership: "public",
  idProperty: "name",
  schema: {
    id: { type: "string", primary: true, maxLength: 60, noTrim: true, required: true, storage: { column: "name" } },
    value: { type: "string", noTrim: true, required: true }
  }
});

/** computer_starts
 * each start of a chat's own computer (conversation_id) from asleep, on whichever server runs it (D-280): its phases,
 * whether it was cold, how long it took and how it ended; at most one under way a computer
 */
export const computerStartResource = defineTableResource({
  name: "computerStarts",
  tableName: "computer_starts",
  ownership: "workspace",
  schema: {
    id: { type: "id", primary: true },
    cold: { type: "boolean", required: true, search: true },
    conversationId: { type: "id", required: true, search: true },
    durationMs: { type: "integer", nullable: true },
    endedAt: { type: "dateTime", nullable: true },
    error: { type: "string", noTrim: true },
    outcome: { type: "string", maxLength: 20, noTrim: true, nullable: true, search: true },
    phase: { type: "string", maxLength: 20, noTrim: true },
    // Each phase's moment, in milliseconds after the start began, in order: [{ phase, ms }].
    phases: { type: "array" },
    retryClaimedAt: { type: "dateTime", nullable: true },
    serverId: { type: "string", maxLength: 200, noTrim: true, required: true, search: true },
    startedAt: { type: "dateTime", required: true },
    workspaceId: { type: "id", hidden: true, search: true }
  }
});
