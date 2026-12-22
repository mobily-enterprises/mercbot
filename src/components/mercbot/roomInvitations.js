import { computed, ref, watch } from "vue";
import { WORKSPACE_INVITE_CREATE_TRANSPORT } from "@jskit-ai/workspaces-core/shared/jsonApiTransports";
import { config } from "../../../config/public.js";
import { currentHome, homeRoutes } from "./homeApi.js";
import { attributesOf, homeChanges, homeList, homeRoute, sendJsonApi } from "./homesApi.js";
import { httpClient as client } from "./httpClient.js";
import { initialsOf } from "./messageAuthors.js";

// Inviting someone new from a room's "+" (J10, plan item 40): one invitation that brings them into the home and that
// room. The home's invitation is JSKIT's, sent by its own route as Settings → Home sends one (it checks who may invite,
// and a copy's limits); the room is then told which invitation brings someone in (the chat routes' /invites,
// packages/bots roomInvites.js), and adds them as they join. Until then the room's picture shows them greyed, with an
// envelope (MercbotRoomScene.vue): the room's invitations matched with the home's own list of those still open, which
// only its owners and admins read. Only a copy that turns invitations on (config/extensions.js) offers any of it.

const { request, post } = homeRoutes(client);
const roomPath = (chatId) => `/chats/${encodeURIComponent(chatId)}/invites`;

/** Whether this copy invites people into homes at all. */
export const invitationsOn = () => config.workspaceInvitations?.enabled === true;

// readable-check: allow module-state - shared resource: the room's picture and its invite card show the same people waiting to join
const waiting = ref({});

/**
 * Who an invitation sent from a room brings into it, still waiting to join, `{ inviteId, email }` each in the room's
 * order: those of the room's invitations (`inviteIds`) the home still lists as open (`homeInvites`, JSKIT's list), so
 * one accepted, refused, withdrawn or past its date waits no more.
 * @param {string[]} inviteIds
 * @param {Array<{ id: string | number, email: string }>} homeInvites
 */
export function waitingToJoin(inviteIds, homeInvites) {
  const open = new Map(homeInvites.map((invite) => [String(invite.id), String(invite.email || "")]));
  return inviteIds.map(String).filter((id) => open.has(id)).map((inviteId) => ({ inviteId, email: open.get(inviteId) }));
}

/**
 * The figures of those waiting to join, as the room's cast stands them (roomScenes.js sceneCast): named by their
 * address's first part, greyed with an envelope until they join.
 * @param {Array<{ inviteId: string, email: string }>} list
 */
export function invitedFigures(list) {
  return list.map(({ inviteId, email }) => {
    const name = String(email).split("@")[0] || "Someone";
    return { key: `invited-${inviteId}`, name, initials: initialsOf(name.replace(/[._-]+/gu, " ")), email, invited: true };
  });
}

/** Those waiting to join the room `chatId`, as last read or sent here. */
export const waitingIn = (chatId) => waiting.value[String(chatId)] || [];

/** Keeps who waits to join a room. */
export function rememberWaiting(chatId, list) {
  waiting.value = { ...waiting.value, [String(chatId)]: list };
}

/** Reads who waits to join the room `chatId`: for the home's owners and admins, where invitations are on. */
export async function loadWaiting(chatId) {
  const [{ inviteIds = [] }, invites] = await Promise.all([request(roomPath(chatId)), homeList(currentHome(), "invites")]);
  rememberWaiting(chatId, waitingToJoin(inviteIds, invites));
  return waitingIn(chatId);
}

/**
 * The figures of those waiting to join a room (invitedFigures), for its picture: read for the home's owners and admins
 * (`manages`), who see the home's invitations, where invitations are on, as the room opens, as its people change (one
 * joined) and as the home's invitations change; never for a quiet corner or the home's everyone chat. Only in a browser.
 * @param {() => object} chat the room drawn
 * @param {() => boolean} manages
 */
export function useWaitingFigures(chat, manages) {
  if (typeof window !== "undefined") {
    watch(() => [chat().id, manages(), (chat().people || []).length, homeChanges.value], () => {
      const room = chat();
      if (manages() && invitationsOn() && !room.directPerson && !room.directBotId && !room.everyone) loadWaiting(room.id).catch(() => {});
    }, { immediate: true });
  }
  return computed(() => invitedFigures(waitingIn(chat().id)));
}

/**
 * Sends the home's invitation to `email` with `roleSid`, then has it bring them into the room `chatId` too; answers how
 * it went out (`status`, JSKIT's delivery status, "sent" when an email went) with its `link`, for the inviter to share
 * when no email went, and `roomFailed` when the home's invitation went but the room couldn't keep it (they join the
 * home, and someone in the room adds them). Refused, it throws the server's words.
 * @param {{ chatId: string, email: string, roleSid?: string }} invitation
 */
export async function inviteIntoRoom({ chatId, email, roleSid = "member" }) {
  const address = String(email).trim().toLowerCase();
  const sent = attributesOf(await sendJsonApi(homeRoute(currentHome(), "/invites"), "POST", WORKSPACE_INVITE_CREATE_TRANSPORT.requestType, {
    email: address,
    roleSid
  }));
  const inviteId = String(sent.createdInviteId || "");
  let roomFailed = false;
  try {
    await post(roomPath(chatId), { inviteId });
    // A new invitation of the same address replaces the one before (JSKIT expires it).
    rememberWaiting(chatId, [...waitingIn(chatId).filter((entry) => entry.inviteId !== inviteId && entry.email !== address), { inviteId, email: address }]);
  } catch {
    roomFailed = true;
  }
  return { inviteId, status: String(sent.inviteDelivery?.status || ""), link: String(sent.inviteUrl || ""), roomFailed };
}
