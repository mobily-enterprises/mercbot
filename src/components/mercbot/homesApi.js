import { computed, ref } from "vue";
import { WORKSPACE_INVITE_REDEEM_TRANSPORT } from "@jskit-ai/workspaces-core/shared/jsonApiTransports";
import { saidByServer } from "./accountApi.js";
import { httpClient as client } from "./httpClient.js";
import { config } from "../../../config/public.js";
import { roleCatalog } from "../../../config/roles.js";
import { HOME_TILES, ON_IDENTITY } from "../../theme/palettes.js";
import { currentHome } from "./homeApi.js";

// The person's homes (D-36), from JSKIT's workspace routes (JSON:API). Shared by the home's
// root page, which needs them to find the right home, and the sidebar's home switcher.
const JSON_API = { "content-type": "application/vnd.api+json", accept: "application/vnd.api+json" };
const read = (url) => client.request(url, { headers: { accept: JSON_API.accept } });

// "Owner", "Admin" or "Member", as config/roles.js names them.
export const roleLabel = (roleSid) => roleCatalog.roles[roleSid]?.label || roleCatalog.roles.member.label;
/** A home's role in the home switcher: said only when the person's roles differ between their homes, else "". */
export const switcherRole = (home, homes) => (new Set(homes.map((entry) => entry.role)).size > 1 ? roleLabel(home.role) : "");

// A home's tile is its initial in a colour picked from its name, so the same home always looks the same, in the home
// switcher and on an invitation to it alike.
const tileColour = (home) => HOME_TILES[[...home.name].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % HOME_TILES.length];
/** @param {{ name: string } | null} home */
export const homeTileStyle = (home) => ({ background: home ? tileColour(home) : HOME_TILES[0], color: ON_IDENTITY });
/** @param {{ name: string }} home */
export const homeInitial = (home) => (home.name.trim()[0] || "H").toUpperCase();

const toHome = (entry) => ({
  id: String(entry.id),
  slug: entry.attributes?.slug || "",
  name: entry.attributes?.name || "",
  role: entry.attributes?.roleSid || "member"
});

// readable-check: allow module-state - shared resource: the home's root page and the sidebar's switcher show one list of the person's homes
const homes = ref(null);
// readable-check: allow module-state - shared resource: every component that asks for the homes shares the one request in flight
let loading = null;
// readable-check: allow module-state - shared resource: counts the reads, so an older one answering after a newer one changes nothing
let homeReads = 0;
// Counts changes to a home's people or invitations heard from the server, so open lists refresh.
// readable-check: allow module-state - shared resource: the server's news arrives in the shell and refreshes lists in other components
export const homeChanges = ref(0);

// A route of a home's own, /api/w/<home><path>: the home itself when path is "".
export const homeRoute = (slug, path) => `/api/w/${encodeURIComponent(slug)}${path}`;

// The longest name a home may have: JSKIT's limit for a workspace's name, past which its server refuses one.
export const HOME_NAME_MAX = 160;

/**
 * What stops a name being a home's, as the server would refuse it (D-103): "" when it may be saved. The name is
 * trimmed first, as the server trims it.
 * @param {string} name
 */
export function homeNameProblem(name) {
  const wanted = String(name || "").trim();
  if (!wanted) return "A home needs a name.";
  return wanted.length > HOME_NAME_MAX ? `A home's name has at most ${HOME_NAME_MAX} characters.` : "";
}

/**
 * The person's homes, read once and shared; `fresh` reads them again, a read of its own even while an older one is on
 * its way (one asked after a home was made must have it). The list is the newest read's: an older read answering later
 * changes nothing, and answers with the newest one.
 */
async function loadHomes({ fresh = false } = {}) {
  if (homes.value && !fresh) return homes.value;
  if (loading && !fresh) return loading;
  const turn = ++homeReads;
  const reading = read("/api/workspaces")
    .then((result) => {
      if (turn !== homeReads) return loading || homes.value;
      homes.value = (result?.data || []).map(toHome);
      return homes.value;
    })
    .finally(() => { if (loading === reading) loading = null; });
  loading = reading;
  return reading;
}

export function useHomes() {
  const load = loadHomes;

  /**
   * Makes a home called `name` at the address `slug` (D-295), which JSKIT keeps, or, when another home has it, that with
   * "-2" (or the next number free) added: the answer's slug is the address the home got.
   * @param {string} name
   * @param {string} [slug]
   */
  async function create(name, slug) {
    const result = await client.request("/api/workspaces", {
      method: "POST",
      headers: JSON_API,
      body: { data: { type: "workspaces", attributes: { name, ...(slug ? { slug } : {}) } } }
    });
    const home = toHome(result.data);
    await load({ fresh: true });
    return home;
  }

  /**
   * Renames a home (D-103) on JSKIT's own route for a workspace's profile (workspace.workspaces.update), which only the
   * home's owners and admins may call and which refuses an empty name or one longer than HOME_NAME_MAX. The list then
   * holds the name the server kept, so the sidebar and the home switcher show it at once; everyone else in the home
   * hears of it (home-changed) and reads theirs again.
   * @param {string} slug
   * @param {string} name
   */
  async function rename(slug, name) {
    const result = await client.request(homeRoute(slug, ""), {
      method: "PATCH",
      headers: JSON_API,
      body: { data: { type: "workspaces", attributes: { name: String(name || "").trim() } } }
    });
    const renamed = toHome(result.data);
    homes.value = (homes.value || []).map((home) => (home.slug === slug ? { ...home, name: renamed.name } : home));
    return renamed;
  }

  /**
   * Whether a home already has the address `slug` (D-295), read before a home is made: JSKIT would give it "-2" without
   * saying so (HomeAddressesFeature.js).
   * @param {string} slug as toHomeSlug makes it
   */
  async function addressTaken(slug) {
    return (await client.request(`/api/home-addresses/${encodeURIComponent(slug)}`)).free === false;
  }

  // The home the page is in, and whether this person may manage its people and settings.
  const current = computed(() => (homes.value || []).find((home) => home.slug === currentHome()) || null);
  const manages = computed(() => ["owner", "admin"].includes(current.value?.role));

  return { homes, current, manages, load, create, rename, addressTaken };
}

// The people in a home (D-36), through JSKIT's workspace routes: everyone in a home can see who's in it. Inviting
// people and changing who's in a home are for a copy that turns invitations on (config/extensions.js); its screens
// build on these parts.
export const attributesOf = (result) => result?.data?.attributes || {};
/** A JSON:API request of `method` to `url`, with the attributes of a `type` document when it has a body. */
export const sendJsonApi = (url, method, type, attributes) => client.request(url, {
  method,
  headers: JSON_API,
  ...(type ? { body: { data: { type, attributes } } } : {})
});
export { read as readJsonApi };

// JSKIT answers a home's lists a page at a time (20 unless asked for more, at most 100), each page with the cursor of
// the next; these lists are read whole, 100 at a time.
const PAGE_SIZE = 100;
/**
 * Every entry of one of a home's lists: "members", or "invites" where a copy has invitations.
 * @param {string} slug
 * @param {string} list
 */
export async function homeList(slug, list) {
  const entries = [];
  let cursor = "";
  do {
    const query = new URLSearchParams({ limit: String(PAGE_SIZE), ...(cursor ? { cursor } : {}) });
    const page = attributesOf(await read(homeRoute(slug, `/${list}?${query}`)));
    entries.push(...(page[list] || []));
    cursor = page.nextCursor || "";
  } while (cursor);
  return entries;
}

export const peopleApi = {
  members: (slug) => homeList(slug, "members")
};

// Invitations into homes (D-36) the signed-in person hasn't answered, shown in the home switcher with Accept and Reject:
// JSKIT lists them (GET /api/workspace/invitations/pending) and answers them (POST /api/workspace/invitations/redeem, the
// invitation's token and "accept" or "refuse"). Only a copy that turns invitations on (config/extensions.js) serves those
// routes; Mercbot itself has them off, so nothing is read and the list stays empty. Accepting by the invitation's link
// or here comes to the same: the list is the server's, so one answered either way is gone at its next read.
// readable-check: allow module-state - shared resource: the home switcher and a phone's drawer button show one list of the person's invitations
const invitations = ref([]);
// readable-check: allow module-state - shared resource: the switcher and the drawer button share the one read in flight
let readingInvitations = null;
// readable-check: allow module-state - shared resource: counts the reads, so an older one answering after a newer one changes nothing
let invitationReads = 0;
// readable-check: allow module-state - shared resource: one answer at a time, whichever switcher (expanded or rail) sends it
const answering = ref(null);

const toInvitation = (entry) => ({
  id: String(entry.id),
  token: String(entry.token || ""),
  slug: String(entry.workspaceSlug || ""),
  name: String(entry.workspaceName || entry.workspaceSlug || ""),
  role: String(entry.roleSid || "member")
});

/**
 * What the switcher says of the person's invitations: "Tom's home invited you", "2 homes invited you", or ""
 * with none.
 * @param {{ name: string }[]} list
 */
export function invitedLine(list) {
  if (!list.length) return "";
  return list.length === 1 ? `${list[0].name} invited you` : `${list.length} homes invited you`;
}

function readInvitations() {
  invitationReads += 1;
  const turn = invitationReads;
  const reading = read("/api/workspace/invitations/pending")
    .then((result) => {
      if (turn === invitationReads) invitations.value = (attributesOf(result).pendingInvites || []).map(toInvitation);
      return invitations.value;
    })
    .finally(() => { if (readingInvitations === reading) readingInvitations = null; });
  readingInvitations = reading;
  return reading;
}

/**
 * The person's pending invitations, read from the server (none, and nothing read, with invitations off). A read on its
 * way is shared, unless `fresh` asks for one started now: the switcher reads them as it starts and opens, and the page
 * again when the server says they changed (useChatEvents.js, `invitations`).
 */
export async function loadInvitations({ fresh = false } = {}) {
  if (config.workspaceInvitations.enabled !== true) return invitations.value;
  return (!fresh && readingInvitations) || readInvitations();
}

export function useInvitations() {
  // The server's words for an answer it refused, by the invitation's token, shown beside that invitation.
  const refusals = ref({});

  /**
   * Answers an invitation: "accept" joins its home with the role it was given (the person's homes are read again, so it
   * is one of theirs before the page goes to it), "refuse" declines it; either way it leaves the list. One answer at a
   * time: a press while one is on its way sends nothing. True once the server took it; false when it didn't, the
   * server's words then in `refusals` under the invitation's token.
   * @param {{ token: string }} invitation
   * @param {"accept" | "refuse"} decision
   */
  async function answerInvitation(invitation, decision) {
    if (answering.value) return false;
    answering.value = { token: invitation.token, decision };
    const { [invitation.token]: _before, ...others } = refusals.value;
    refusals.value = others;
    try {
      await sendJsonApi("/api/workspace/invitations/redeem", "POST", WORKSPACE_INVITE_REDEEM_TRANSPORT.requestType, {
        token: invitation.token,
        decision
      });
      invitations.value = invitations.value.filter((entry) => entry.token !== invitation.token);
      if (decision === "accept") await loadHomes({ fresh: true }).catch(() => {});
      loadInvitations({ fresh: true }).catch(() => {});
      return true;
    } catch (error) {
      refusals.value = { ...refusals.value, [invitation.token]: saidByServer(error, "That invitation couldn't be answered. Try again.") };
      return false;
    } finally {
      answering.value = null;
    }
  }

  const line = computed(() => invitedLine(invitations.value));

  return { invitations, line, answering, refusals, loadInvitations, answerInvitation };
}
